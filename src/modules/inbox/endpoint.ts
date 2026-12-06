import { inArray } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import type { SecretBox } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { makeUrlUnder } from '../../infra/url.js';
import { CHANGE_TYPES, LIFECYCLE_EVENTS, type NotificationUrls } from '../../product/port.js';
import { makeTeamsCorrelationId } from '../bridging/correlation.js';
import { subscriptions } from '../subscription/schema.js';
import { isExpectedClientState } from '../subscription/subscriptions.js';
import { inbox, type InboxKind } from './schema.js';

const NOTIFICATION_PATH = 'graph/notifications';
const LIFECYCLE_PATH = 'graph/lifecycle';

// A notification names a chat message by its chat and its own id, as in
// chats('19:…@unq.gbl.spaces')/messages('1612289765949') (Chat message notifications, Microsoft
// Learn, updated 2026-04-03, read 2026-12-05). The page shows no notification of a subscription to
// one user's chats, which may put more in front: the chat and the message are looked for anywhere
// in the resource.
const CHAT_MESSAGE_RESOURCE = /chats\('([^']{1,512})'\)\/messages\('([^']{1,256})'\)/;

const subscriptionId = z.string().min(1).max(256);
const clientState = z.string().max(256).optional();
const envelope = z.object({ value: z.array(z.unknown()) });
const changeNotification = z.object({
	subscriptionId,
	clientState,
	changeType: z.enum(CHANGE_TYPES),
	resource: z.string().max(1024)
});
const lifecycleNotification = z.object({
	subscriptionId,
	clientState,
	lifecycleEvent: z.enum(LIFECYCLE_EVENTS)
});

type InboxEvent = Pick<typeof inbox.$inferInsert, 'event' | 'resource' | 'chatId' | 'messageId'>;

// What every item Graph posts carries: its subscription, and that subscription's clientState.
interface SubscriptionItem {
	readonly subscriptionId: string;
	readonly clientState?: string | undefined;
}

// One of the two URLs Graph posts to: what it accepts, what the inbox keeps of it, the ids that log
// what was kept, and how it counts what it drops.
interface InboxRoute<T extends SubscriptionItem> {
	readonly path: string;
	readonly kind: InboxKind;
	readonly schema: z.ZodType<T>;
	readonly toInboxEvent: (item: T) => InboxEvent;
	readonly makeStoredIds: (event: InboxEvent) => LogIds;
	readonly drop: (ids: LogIds, item: T | null) => void;
}

interface Admitted<T extends SubscriptionItem> {
	readonly item: T;
	readonly linkId: string;
}

export interface NotificationEndpointDeps {
	readonly database: DatabaseHandle;
	readonly secretBox: SecretBox;
	readonly logger: Logger;
	readonly metrics: Metrics;
	// Called once what Graph posted waits in the inbox, with its kind: a notification waits for the
	// inbox worker, a lifecycle event for the subscription manager.
	readonly onStored: (kind: InboxKind) => void;
}

export function makeNotificationUrls(publicUrl: string): NotificationUrls {
	return {
		notificationUrl: makeUrlUnder(publicUrl, NOTIFICATION_PATH).toString(),
		lifecycleNotificationUrl: makeUrlUnder(publicUrl, LIFECYCLE_PATH).toString()
	};
}

// Graph's change notifications and lifecycle events, which Microsoft posts over public HTTPS. Each
// carries its subscription's clientState, which stands in for a signature: what an unknown
// subscription sent, or what carries another clientState, is dropped. The rest waits in the inbox,
// and Graph gets its answer without the TeamsAdapter being called. A failure gets 500, and Graph
// posts again.
export function registerNotificationRoutes(
	app: FastifyInstance,
	deps: NotificationEndpointDeps
): void {
	registerInboxRoute(app, deps, {
		path: NOTIFICATION_PATH,
		kind: 'notification',
		schema: changeNotification,
		toInboxEvent: (item) => {
			const [, chatId = null, messageId = null] = CHAT_MESSAGE_RESOURCE.exec(item.resource) ?? [];
			return { event: item.changeType, resource: item.resource, chatId, messageId };
		},
		// A chat message's correlation id starts with its notification.
		makeStoredIds: ({ chatId, messageId }): LogIds =>
			typeof chatId === 'string' && typeof messageId === 'string'
				? { messageId, correlationId: makeTeamsCorrelationId(chatId, messageId) }
				: {},
		drop: (ids) => {
			deps.logger.warn(ids, 'notification dropped');
			deps.metrics.notifications.inc({ outcome: 'rejected' });
		}
	});
	registerInboxRoute(app, deps, {
		path: LIFECYCLE_PATH,
		kind: 'lifecycle',
		schema: lifecycleNotification,
		toInboxEvent: (item) => ({ event: item.lifecycleEvent }),
		makeStoredIds: ({ event }) => ({ lifecycleEvent: event }),
		drop: (ids, item) => {
			deps.logger.warn(ids, 'lifecycle event dropped');
			deps.metrics.lifecycleEvents.inc({
				event: item?.lifecycleEvent ?? 'unknown',
				result: 'rejected'
			});
		}
	});
}

function registerInboxRoute<T extends SubscriptionItem>(
	app: FastifyInstance,
	deps: NotificationEndpointDeps,
	route: InboxRoute<T>
): void {
	app.post(`/${route.path}`, async (request, reply) => {
		const token = findValidationToken(request.query);
		if (token !== null) return sendValidationToken(reply, token);
		const received = envelope.safeParse(request.body);
		if (!received.success) return reply.code(400).send({ error: 'Expected a value array' });
		try {
			await saveInboxItems(deps, route, received.data.value, request.id);
			return await reply.code(202).send();
		} catch (error: unknown) {
			const ids = { requestId: request.id, kind: route.kind };
			reportError(deps.logger, error, ids, 'inbox items not stored');
			return reply.code(500).send({ error: 'Not stored' });
		}
	});
}

// Graph validates both URLs when it creates or renews a subscription: the decoded token comes back
// as plain text.
function findValidationToken(query: unknown): string | null {
	if (typeof query !== 'object' || query === null || !('validationToken' in query)) return null;
	return typeof query.validationToken === 'string' ? query.validationToken : null;
}

async function sendValidationToken(reply: FastifyReply, token: string): Promise<FastifyReply> {
	return reply
		.code(200)
		.header('x-content-type-options', 'nosniff')
		.type('text/plain; charset=utf-8')
		.send(token);
}

async function saveInboxItems<T extends SubscriptionItem>(
	deps: NotificationEndpointDeps,
	route: InboxRoute<T>,
	items: readonly unknown[],
	requestId: string
): Promise<void> {
	const admitted = await admit(deps, parseEach(route.schema, items), route.drop);
	if (admitted.length === 0) return;
	const rows = admitted.map(({ item, linkId }) => ({
		kind: route.kind,
		linkId,
		subscriptionId: item.subscriptionId,
		...route.toInboxEvent(item)
	}));
	await deps.database.db.insert(inbox).values(rows);
	for (const row of rows) {
		const ids = { requestId, kind: route.kind, linkId: row.linkId, ...route.makeStoredIds(row) };
		deps.logger.info(ids, 'inbox item stored');
	}
	deps.onStored(route.kind);
}

// Each item on its own: one that is not Graph's shape is dropped, and the others still count.
function parseEach<T extends SubscriptionItem>(
	schema: z.ZodType<T>,
	items: readonly unknown[]
): Array<T | null> {
	return items.map((item) => {
		const parsed = schema.safeParse(item);
		return parsed.success ? parsed.data : null;
	});
}

// Keeps what a known subscription sent with its clientState; drops the rest, logging ids only.
async function admit<T extends SubscriptionItem>(
	deps: NotificationEndpointDeps,
	items: ReadonlyArray<T | null>,
	drop: (ids: LogIds, item: T | null) => void
): Promise<Array<Admitted<T>>> {
	const ids = items.flatMap((item) => (item === null ? [] : [item.subscriptionId]));
	const known =
		ids.length === 0
			? []
			: await deps.database.db
					.select({
						linkId: subscriptions.linkId,
						subscriptionId: subscriptions.subscriptionId,
						clientState: subscriptions.clientState,
						keyId: subscriptions.keyId
					})
					.from(subscriptions)
					.where(inArray(subscriptions.subscriptionId, ids));
	const admitted: Array<Admitted<T>> = [];
	for (const item of items) {
		if (item === null) {
			drop({ reason: 'malformed' }, null);
			continue;
		}
		const subscription = known.find(
			(candidate) => candidate.subscriptionId === item.subscriptionId
		);
		if (subscription === undefined) {
			drop({ subscriptionId: item.subscriptionId, reason: 'unknown subscription' }, item);
			continue;
		}
		if (!isExpectedClientState(deps.secretBox, subscription, item.clientState)) {
			const reason = 'client state mismatch';
			drop({ subscriptionId: item.subscriptionId, linkId: subscription.linkId, reason }, item);
			continue;
		}
		admitted.push({ item, linkId: subscription.linkId });
	}
	return admitted;
}
