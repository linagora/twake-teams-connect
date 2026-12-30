import { and, eq } from 'drizzle-orm';

import type { InboundEvent } from '../../homeserver/events.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { isDirectChat } from '../bot/direct-chats.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import { saveOpeningStopped } from '../bridging/portal-room.js';
import { messageMappings, portalRooms, relayedImages } from '../bridging/schema.js';
import { isPastRetention } from '../retention/age.js';
import { sendQueue, type SendKind } from './schema.js';

// What an event of a portal room queues: its kind, and for a reaction, or its taking back, an edit
// or a deletion, the event it concerns.
interface QueuedKind {
	readonly kind: SendKind;
	readonly annotatedEventId: string | null;
}

// The events of a room that may carry a message or a reaction: the changes of its members and of its
// encryption are other handlers' (member-changes, portal-room-encryption).
type MessageEvent = Exclude<InboundEvent, { kind: 'invite' | 'memberRemoval' | 'encryption' }>;

// Queues each text message, emote, image, file and reaction of a portal room for its Teams chat, the
// redaction of a reaction it queued, and each edit and each deletion of a message the bridge
// carried, either way, once, in the transaction that applies its homeserver transaction (#404). The
// queue takes a chat's events in their order, so that a reaction's redaction, an edit or a deletion
// comes after the event it concerns, a message still waiting to be sent included. The worker decides
// what of them crosses: Teams' edit and deletion need a permission the sign-in lacks, which only a
// tenant admin's consent gives (docs/research/2026-12-07-beyond-plain-text.md, B.4 and B.5, and
// "Result of R18, 2026-12-25"), and the bridge bot answers a change that does not cross with a
// notice, in reply to its message (#11, #160). A message of a type the bridge does not carry, such as
// a poll, gets its notice here, in reply to itself. An event the bridge never carried, as a notice
// of the bridge bot, queues nothing, and neither do the edit and the deletion of a message whose
// send failed, which its own notice answered. The bridge's own events never come here: the
// transactions endpoint leaves out those of its bot and its ghosts. An event the homeserver delivers
// again, in another transaction, is logged and queued no more. A message stops the room's opening
// notice and history if they were still to come, since they would show after it (#11, #98). Nothing
// of a room the bridge found encrypted goes, nor gets a notice: the bridge relays the room no more,
// which its bot said once (#12). A message of a room the bridge does not know gets a notice if the
// room turns out to be a portal room, which a restore of the database forgot (#551).
//
// In a room older than the retention of the ids, where the bridge admin set one, the edit and the
// deletion of an event the bridge does not know are queued too: the worker tells by the event's age
// whether the purge erased its ids, and the author learns then that Teams still shows the message as
// it was (#552).
export function makeSendQueueHandler(
	logger: Logger,
	messageIdRetentionMs: number | null
): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind === 'invite' || event.kind === 'memberRemoval' || event.kind === 'encryption') {
			return;
		}
		const [room] = await tx
			.select({
				teamsChatId: portalRooms.teamsChatId,
				createdAt: portalRooms.createdAt,
				encryptedAt: portalRooms.encryptedAt
			})
			.from(portalRooms)
			.where(eq(portalRooms.roomId, event.roomId));
		const { eventId, roomId } = event;
		const ids = { transactionId, eventId, roomId, correlationId: makeMatrixCorrelationId(eventId) };
		if (room === undefined) {
			if (!isMessage(event) || (await isDirectChat(tx, roomId))) return;
			await enqueueHomeserverAction(tx, {
				kind: 'portalRoomNotice',
				roomId,
				notice: { kind: 'roomForgotten' },
				inReplyTo: eventId,
				audience: { kind: 'person', matrixUserId: event.sender }
			});
			afterCommit(async () => {
				logger.info(ids, 'message of an unknown room not sent to Teams');
			});
			return;
		}
		if (room.encryptedAt !== null) {
			afterCommit(async () => {
				logger.info(ids, 'event of an encrypted portal room not sent to Teams');
			});
			return;
		}
		if (event.kind === 'other') {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId,
				notice: { kind: 'messageNotSent' },
				inReplyTo: eventId,
				audience: { kind: 'person', matrixUserId: event.sender }
			});
			// A message of another type shows in the room as any message does.
			await saveOpeningStopped(tx, room.teamsChatId);
			afterCommit(async () => {
				logger.info({ ...ids, notice: 'messageNotSent' }, 'change not sent to Teams');
			});
			return;
		}
		const mayHoldErasedIds = isPastRetention(room.createdAt, messageIdRetentionMs);
		const queuedKind = await findQueuedKind(tx, event, room.teamsChatId, mayHoldErasedIds);
		if (queuedKind === null) return;
		const queued = await tx
			.insert(sendQueue)
			.values({
				eventId,
				roomId,
				teamsChatId: room.teamsChatId,
				...queuedKind,
				sender: event.sender
			})
			.onConflictDoNothing()
			.returning({ eventId: sendQueue.eventId });
		if (queuedKind.kind === 'message') await saveOpeningStopped(tx, room.teamsChatId);
		afterCommit(async () => {
			logger.info(
				{ ...ids, kind: queuedKind.kind },
				queued.length === 0 ? 'message already queued' : 'message queued'
			);
		});
	};
}

// Whether the event is a message of its own, of a type that the bridge carries or not, rather than a
// change of another event.
function isMessage({ kind }: MessageEvent): boolean {
	return kind !== 'reaction' && kind !== 'redaction' && kind !== 'edit';
}

async function findQueuedKind(
	tx: DatabaseTransaction,
	event: MessageEvent,
	teamsChatId: string,
	mayHoldErasedIds: boolean
): Promise<QueuedKind | null> {
	const isToQueue = async (eventId: string): Promise<boolean> =>
		(await findCarriage(tx, teamsChatId, eventId)) ?? mayHoldErasedIds;
	switch (event.kind) {
		case 'reaction':
			return { kind: 'reaction', annotatedEventId: event.relatesTo };
		case 'redaction': {
			const [redacted] = await tx
				.select({ kind: sendQueue.kind, annotatedEventId: sendQueue.annotatedEventId })
				.from(sendQueue)
				.where(eq(sendQueue.eventId, event.redacts));
			if (redacted?.kind === 'reaction') {
				return { kind: 'reaction_removal', annotatedEventId: redacted.annotatedEventId };
			}
			return (await isToQueue(event.redacts))
				? { kind: 'deletion', annotatedEventId: event.redacts }
				: null;
		}
		case 'edit':
			return (await isToQueue(event.replaces))
				? { kind: 'edit', annotatedEventId: event.replaces }
				: null;
		case 'other':
			return null;
		default:
			return { kind: 'message', annotatedEventId: null };
	}
}

// Whether the bridge carried the event as a Teams message, or may have: a message of the queue whose
// send did not fail, since a failed one is in no chat and its own notice answered it, or the first
// event, an image or a file of a Teams message that the bridge relayed. The queue holds the
// messages that its internal users sent from Twake Chat, the message map holds what it relayed; null
// for an event that neither holds.
async function findCarriage(
	tx: DatabaseTransaction,
	teamsChatId: string,
	eventId: string
): Promise<boolean | null> {
	const [queued] = await tx
		.select({ kind: sendQueue.kind, state: sendQueue.state })
		.from(sendQueue)
		.where(eq(sendQueue.eventId, eventId));
	if (queued !== undefined) return queued.kind === 'message' && queued.state !== 'failed';
	const [mapped] = await tx
		.select({ eventId: messageMappings.eventId })
		.from(messageMappings)
		.where(and(eq(messageMappings.teamsChatId, teamsChatId), eq(messageMappings.eventId, eventId)));
	if (mapped !== undefined) return true;
	const [image] = await tx
		.select({ eventId: relayedImages.eventId })
		.from(relayedImages)
		.where(and(eq(relayedImages.teamsChatId, teamsChatId), eq(relayedImages.eventId, eventId)));
	return image === undefined ? null : true;
}
