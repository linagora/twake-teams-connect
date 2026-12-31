import { eq } from 'drizzle-orm';
import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import type { Counter } from 'prom-client';
import { z } from 'zod';

import { hashToken } from '../../../infra/crypto.js';
import type { DatabaseHandle } from '../../../infra/db.js';
import { reportError, type LogIds } from '../../../infra/errors.js';
import type { Logger } from '../../../infra/logger.js';
import { makeMatrixCorrelationId } from '../../../modules/bridging/correlation.js';
import { PUSH_GATEWAY_PATH } from '../../config.js';
import { stampPush } from '../pairing/end.js';
import { pairings } from '../pairing/schema.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { activityNotifications, type ActivityNotificationKind } from './schema.js';

// Anyone may call a public push gateway, so that one call costs no more than the largest push a
// homeserver makes. A push holds its event's content, which the service leaves out, and an event is
// at most 65536 bytes long.
const BODY_LIMIT_BYTES = 128 * 1_024;
// Synapse names one pusher in a push, and the API lets a homeserver name all those of a person.
const MAX_DEVICES = 100;
// The Matrix specification's bounds of an identifier and of a pushkey, and Synapse's of a display
// name (v1.160.0, all read 2026-12-31).
const MAX_ID_LENGTH = 255;
const MAX_PUSHKEY_LENGTH = 512;
const MAX_NAME_LENGTH = 256;

const matrixId = z.string().min(1).max(MAX_ID_LENGTH);

// What the service reads of a push, in the form Synapse sends by default (Synapse v1.160.0's HTTP
// pusher, read 2026-12-17): the event, its room and type, the display name of who sent it, for a
// member event its membership and whether the pusher's user is its target, and the pushkey of each
// pusher it goes to. A badge, which Synapse pushes when a read receipt changes the count of unread
// rooms, names no event and has a null type. The schema leaves out the rest, the message's content
// first, which the service never reads, stores or logs.
const push = z.object({
	notification: z.object({
		event_id: matrixId.optional(),
		room_id: matrixId.optional(),
		type: z.string().nullish(),
		// A member event may hold a longer name than a profile: it is cut, since the message counts.
		sender_display_name: z
			.string()
			.min(1)
			.transform((name) => [...name].slice(0, MAX_NAME_LENGTH).join(''))
			.optional(),
		membership: z.string().optional(),
		user_is_target: z.boolean().optional(),
		devices: z
			.array(z.object({ pushkey: z.string().min(1).max(MAX_PUSHKEY_LENGTH) }))
			.min(1)
			.max(MAX_DEVICES)
	})
});

// The push gateway API's name for what a push tells of and whom it goes to.
type PushNotification = z.infer<typeof push>['notification'];

// What waits for the Teams colleague, from a push: the event, a new message or an invitation, its
// chat, and the display name of who sent it.
interface PushedActivity {
	readonly eventId: string;
	readonly kind: ActivityNotificationKind;
	readonly roomId: string;
	readonly senderName: string;
}

// What a push brought one of its pushers: an activity notification stored for the Teams user of the
// pusher's pairing; nothing, for one stored already, a badge or a push of anything else; or, for a
// pushkey of no pairing, its rejection, on which the homeserver drops the pusher.
type PushResult = PairingResult | Rejection;

interface PairingResult {
	readonly outcome: 'stored' | 'duplicate' | 'badge' | 'ignored';
	readonly pairingId: string;
}

interface Rejection {
	readonly outcome: 'rejected_pushkey';
	readonly pushkey: string;
}

function isRejection(result: PushResult): result is Rejection {
	return result.outcome === 'rejected_pushkey';
}

const LOG_MESSAGES: Readonly<Record<PushResult['outcome'], string>> = {
	stored: 'activity notification stored',
	duplicate: 'activity notification stored already',
	badge: 'badge ignored',
	ignored: 'push ignored',
	rejected_pushkey: 'pushkey rejected'
};

export interface PushGatewayDeps {
	readonly database: DatabaseHandle;
	readonly registry: TenantRegistry;
	readonly pushOutcomes: Counter<'outcome'>;
	readonly logger: Logger;
	// Called once an activity notification is stored, so that it goes at once.
	readonly onStored: () => void;
}

// The push gateway, which a homeserver calls for each event that notifies a paired session (spec
// #188). A push names no Matrix user: its pushkey maps to a pairing, and the pairing to the Teams
// user. Every answer but a push's is its status alone.
export function registerPushGateway(app: FastifyInstance, deps: PushGatewayDeps): void {
	// A scope of its own keeps its error handler off the probes and the pairing route. Fastify loads
	// it when the server starts listening.
	void app.register(async (scope) => {
		// A body Fastify cannot read, not JSON, too long or of another type, is no push.
		scope.setErrorHandler(async (error: FastifyError, request, reply) => {
			if ((error.statusCode ?? 500) >= 500) {
				return answerFailure(deps, reply, error, { requestId: request.id });
			}
			countUnreadable(deps, request.id);
			return reply.code(400).send();
		});
		scope.post(PUSH_GATEWAY_PATH, { bodyLimit: BODY_LIMIT_BYTES }, async (request, reply) => {
			const parsed = push.safeParse(request.body);
			if (!parsed.success) {
				countUnreadable(deps, request.id);
				return reply.code(400).send();
			}
			const { notification } = parsed.data;
			let results: readonly PushResult[];
			try {
				results = await savePush(deps, notification);
			} catch (error: unknown) {
				return answerFailure(deps, reply, error, makePushIds(notification));
			}
			countAndLog(deps, notification, results);
			if (results.some(({ outcome }) => outcome === 'stored')) deps.onStored();
			return reply.send({ rejected: results.filter(isRejection).map(({ pushkey }) => pushkey) });
		});
	});
}

// The types of a new message, a sticker's included, in the clear or encrypted: the homeserver reads
// no more of an encrypted one than its type (spec #188).
const MESSAGE_TYPES: ReadonlySet<string> = new Set([
	'm.room.message',
	'm.sticker',
	'm.room.encrypted'
]);

// Only a new message and an invitation of the Teams colleague wait for them: a call, a badge and
// every other push leave their activity feed alone (spec #188).
function findActivity(notification: PushNotification): PushedActivity | null {
	const { event_id: eventId, room_id: roomId, sender_display_name: senderName } = notification;
	const kind = findActivityKind(notification);
	if (kind === null || eventId === undefined || roomId === undefined || senderName === undefined) {
		return null;
	}
	return { kind, eventId, roomId, senderName };
}

function findActivityKind({
	type,
	membership,
	user_is_target: userIsTarget
}: PushNotification): ActivityNotificationKind | null {
	if (typeof type === 'string' && MESSAGE_TYPES.has(type)) return 'message';
	if (type === 'm.room.member' && membership === 'invite' && userIsTarget === true) {
		return 'invitation';
	}
	return null;
}

// A badge names no event (Synapse v1.160.0's HTTP pusher, read 2026-12-17).
function isBadge(notification: PushNotification): boolean {
	return notification.event_id === undefined;
}

// Stores, in one commit, an activity notification for the Teams user of each pushkey's pairing. A
// pairing of a home tenant that the registry does not hold is none: its pushkey is rejected. Any push
// shows that the pairing's session is in use, one that stores nothing included.
async function savePush(
	deps: PushGatewayDeps,
	notification: PushNotification
): Promise<readonly PushResult[]> {
	const activity = findActivity(notification);
	return deps.database.db.transaction(async (tx) => {
		const results: PushResult[] = [];
		for (const { pushkey } of notification.devices) {
			const [pairing] = await tx
				.select({
					id: pairings.id,
					tenantId: deps.registry.computeTenantId(pairings.tenantId),
					teamsUserId: pairings.teamsUserId
				})
				.from(pairings)
				.where(eq(pairings.pushkeyHash, hashToken(pushkey)));
			const tenantId = pairing?.tenantId ?? null;
			if (
				pairing === undefined ||
				tenantId === null ||
				!(await deps.registry.holdTenant(tx, tenantId)) ||
				!(await stampPush(tx, pairing.id))
			) {
				results.push({ outcome: 'rejected_pushkey', pushkey });
				continue;
			}
			if (activity === null) {
				results.push({
					outcome: isBadge(notification) ? 'badge' : 'ignored',
					pairingId: pairing.id
				});
				continue;
			}
			const stored = await tx
				.insert(activityNotifications)
				.values({
					tenantId,
					teamsUserId: pairing.teamsUserId,
					pairingId: pairing.id,
					...activity
				})
				.onConflictDoNothing()
				.returning({ id: activityNotifications.id });
			results.push({
				outcome: stored.length === 0 ? 'duplicate' : 'stored',
				pairingId: pairing.id
			});
		}
		return results;
	});
}

// Without a 2xx answer, the homeserver pushes again, with a backoff.
async function answerFailure(
	deps: PushGatewayDeps,
	reply: FastifyReply,
	error: unknown,
	ids: LogIds
): Promise<FastifyReply> {
	deps.pushOutcomes.inc({ outcome: 'failed' });
	reportError(deps.logger, error, ids, 'push failed');
	return reply.code(503).send();
}

// A body that is no push names nothing a log line could: its request's id alone.
function countUnreadable(deps: PushGatewayDeps, requestId: string): void {
	deps.pushOutcomes.inc({ outcome: 'bad_request' });
	deps.logger.info({ requestId }, 'push unreadable');
}

// A log line names the event, which is also the correlation id, the room and the pairing by their
// ids, never who sent it, the message, the Teams user or the pushkey. A badge names no event and no
// room.
function makePushIds(notification: PushNotification): LogIds {
	const { event_id: eventId, room_id: roomId } = notification;
	return {
		...(eventId === undefined ? {} : { eventId, correlationId: makeMatrixCorrelationId(eventId) }),
		...(roomId === undefined ? {} : { roomId })
	};
}

// One line for each pairing, and one for all the pushkeys of none, which anyone may send in number.
function countAndLog(
	deps: PushGatewayDeps,
	notification: PushNotification,
	results: readonly PushResult[]
): void {
	const ids = makePushIds(notification);
	let rejected = 0;
	for (const result of results) {
		deps.pushOutcomes.inc({ outcome: result.outcome });
		if (isRejection(result)) rejected += 1;
		else deps.logger.info({ ...ids, pairingId: result.pairingId }, LOG_MESSAGES[result.outcome]);
	}
	if (rejected > 0) {
		deps.logger.info({ ...ids, pushkeys: rejected }, LOG_MESSAGES.rejected_pushkey);
	}
}
