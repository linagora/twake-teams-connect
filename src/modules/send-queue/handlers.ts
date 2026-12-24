import { eq } from 'drizzle-orm';

import type { InboundEvent } from '../../homeserver/events.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { Notice } from '../../notices.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import { saveOpeningStopped } from '../bridging/portal-room.js';
import { portalRooms } from '../bridging/schema.js';
import { sendQueue, type SendKind, type SendState } from './schema.js';

// What an event of a portal room queues: its kind, and for a reaction, or its taking back, the event
// it annotates.
interface QueuedKind {
	readonly kind: SendKind;
	readonly annotatedEventId: string | null;
}

// A notice that tells an internal user what of theirs did not reach Teams, and the event it answers.
interface UnsentNotice {
	readonly notice: Notice;
	readonly inReplyTo: string;
}

// The events of a room that may carry a message or a reaction: the changes of its members and of its
// encryption are other handlers' (member-changes, portal-room-encryption).
type MessageEvent = Exclude<InboundEvent, { kind: 'invite' | 'memberRemoval' | 'encryption' }>;

// The states of a message's send after which its Teams message is in the chat, or may be: one still
// pending goes as the homeserver serves its event then, and one that failed is in no chat.
const REACHED_STATES: ReadonlySet<SendState> = new Set(['sending', 'sent', 'unknown']);

// Queues each text message, emote, image, file and reaction of a portal room for its Teams chat, and the
// redaction of a reaction it queued, once, in the transaction that applies its homeserver
// transaction; the queue takes a chat's events in their order, so that a reaction's redaction comes
// after it. An edit or a redaction of a message stays out: Teams' edit and deletion need a
// permission the sign-in lacks (docs/research/2026-12-07-beyond-plain-text.md, B.4 and B.5), and so
// does a message of a type the bridge does not carry, such as a poll: the bridge bot tells the
// internal user so, in reply (#11). The bridge's own events never come here: the transactions
// endpoint leaves out those of its bot and its ghosts. An event the homeserver delivers again, in
// another transaction, is logged and queued no more. A message stops the room's opening notice and
// history if they were still to come, since they would show after it (#11, #98). Nothing of a room
// the bridge found encrypted goes, nor gets a notice: the bridge relays the room no more, which its
// bot said once (#12).
export function makeSendQueueHandler(logger: Logger): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind === 'invite' || event.kind === 'memberRemoval' || event.kind === 'encryption') {
			return;
		}
		const [room] = await tx
			.select({ teamsChatId: portalRooms.teamsChatId, encryptedAt: portalRooms.encryptedAt })
			.from(portalRooms)
			.where(eq(portalRooms.roomId, event.roomId));
		if (room === undefined) return;
		const { eventId, roomId } = event;
		const ids = { transactionId, eventId, roomId, correlationId: makeMatrixCorrelationId(eventId) };
		if (room.encryptedAt !== null) {
			afterCommit(async () => {
				logger.info(ids, 'event of an encrypted portal room not sent to Teams');
			});
			return;
		}
		const unsent = await fetchUnsentNotice(tx, event);
		if (unsent !== null) {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId,
				...unsent,
				audience: { kind: 'person', matrixUserId: event.sender }
			});
			// A message of another type shows in the room as any message does.
			if (event.kind === 'other') await saveOpeningStopped(tx, room.teamsChatId);
			afterCommit(async () => {
				logger.info({ ...ids, notice: unsent.notice.kind }, 'change not sent to Teams');
			});
			return;
		}
		const queuedKind = await findQueuedKind(tx, event);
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
			logger.info(ids, queued.length === 0 ? 'message already queued' : 'message queued');
		});
	};
}

// An edit of a message the bridge sent to Teams, or tries to, answers that message, and so does a
// redaction of one it sent or may have; a message of a type the bridge does not carry answers
// itself.
async function fetchUnsentNotice(
	tx: DatabaseTransaction,
	event: MessageEvent
): Promise<UnsentNotice | null> {
	switch (event.kind) {
		case 'edit': {
			const state = await fetchMessageSendState(tx, event.replaces);
			return state !== null && state !== 'failed'
				? { notice: { kind: 'editNotSent' }, inReplyTo: event.replaces }
				: null;
		}
		case 'redaction': {
			const state = await fetchMessageSendState(tx, event.redacts);
			return state !== null && REACHED_STATES.has(state)
				? { notice: { kind: 'deletionNotSent' }, inReplyTo: event.redacts }
				: null;
		}
		case 'other':
			return { notice: { kind: 'messageNotSent' }, inReplyTo: event.eventId };
		default:
			return null;
	}
}

// Where the send of a message of a portal room stands, by its event id, or null for an event the
// queue holds as another kind, or not at all.
async function fetchMessageSendState(
	tx: DatabaseTransaction,
	eventId: string
): Promise<SendState | null> {
	const [queued] = await tx
		.select({ kind: sendQueue.kind, state: sendQueue.state })
		.from(sendQueue)
		.where(eq(sendQueue.eventId, eventId));
	return queued?.kind === 'message' ? queued.state : null;
}

async function findQueuedKind(
	tx: DatabaseTransaction,
	event: MessageEvent
): Promise<QueuedKind | null> {
	switch (event.kind) {
		case 'reaction':
			return { kind: 'reaction', annotatedEventId: event.relatesTo };
		case 'redaction': {
			const [redacted] = await tx
				.select({ kind: sendQueue.kind, annotatedEventId: sendQueue.annotatedEventId })
				.from(sendQueue)
				.where(eq(sendQueue.eventId, event.redacts));
			return redacted?.kind === 'reaction'
				? { kind: 'reaction_removal', annotatedEventId: redacted.annotatedEventId }
				: null;
		}
		case 'edit':
		case 'other':
			return null;
		default:
			return { kind: 'message', annotatedEventId: null };
	}
}
