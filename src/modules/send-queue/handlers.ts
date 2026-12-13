import { eq } from 'drizzle-orm';

import type { InboundEvent } from '../../homeserver/events.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import { saveHistoryImported } from '../bridging/portal-room.js';
import { portalRooms } from '../bridging/schema.js';
import { sendQueue, type SendKind } from './schema.js';

// What an event of a portal room queues: its kind, and for a reaction, or its taking back, the event
// it annotates.
interface QueuedKind {
	readonly kind: SendKind;
	readonly annotatedEventId: string | null;
}

// Queues each text message, emote, image, file and reaction of a portal room for its Teams chat, and the
// redaction of a reaction it queued, once, in the transaction that applies its homeserver
// transaction; the queue takes a chat's events in their order, so that a reaction's redaction comes
// after it. The redaction of anything else stays out: a deletion from Twake Chat needs a permission
// the sign-in lacks (docs/research/2026-12-07-beyond-plain-text.md, B.5). The bridge's own events
// never come here: the transactions endpoint leaves out those of its bot and its ghosts. An event
// the homeserver delivers again, in another transaction, is logged and queued no more. A message
// stops the room's history if it was still to come, since the rest would show after it (#98).
export function makeSendQueueHandler(logger: Logger): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind === 'invite') return;
		const [room] = await tx
			.select({ teamsChatId: portalRooms.teamsChatId })
			.from(portalRooms)
			.where(eq(portalRooms.roomId, event.roomId));
		if (room === undefined) return;
		const queuedKind = await findQueuedKind(tx, event);
		if (queuedKind === null) return;
		const queued = await tx
			.insert(sendQueue)
			.values({
				eventId: event.eventId,
				roomId: event.roomId,
				teamsChatId: room.teamsChatId,
				...queuedKind,
				sender: event.sender
			})
			.onConflictDoNothing()
			.returning({ eventId: sendQueue.eventId });
		if (queuedKind.kind === 'message') await saveHistoryImported(tx, room.teamsChatId);
		const { eventId, roomId } = event;
		const ids = { transactionId, eventId, roomId, correlationId: makeMatrixCorrelationId(eventId) };
		afterCommit(async () => {
			logger.info(ids, queued.length === 0 ? 'message already queued' : 'message queued');
		});
	};
}

async function findQueuedKind(
	tx: DatabaseTransaction,
	event: Exclude<InboundEvent, { kind: 'invite' }>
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
		default:
			return { kind: 'message', annotatedEventId: null };
	}
}
