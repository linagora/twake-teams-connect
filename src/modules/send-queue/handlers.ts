import { eq } from 'drizzle-orm';

import type { EventHandler } from '../../homeserver/transactions.js';
import type { Logger } from '../../infra/logger.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import { portalRooms } from '../bridging/schema.js';
import { sendQueue } from './schema.js';

// Queues each text message, emote and image of a portal room for its Teams chat, once, in the transaction
// that applies its homeserver transaction. The bridge's own events never come here: the
// transactions endpoint leaves out those of its bot and its ghosts. An event the homeserver
// delivers again, in another transaction, is logged and queued no more.
export function makeSendQueueHandler(logger: Logger): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind === 'invite') return;
		const [room] = await tx
			.select({ teamsChatId: portalRooms.teamsChatId })
			.from(portalRooms)
			.where(eq(portalRooms.roomId, event.roomId));
		if (room === undefined) return;
		const queued = await tx
			.insert(sendQueue)
			.values({
				eventId: event.eventId,
				roomId: event.roomId,
				teamsChatId: room.teamsChatId,
				sender: event.sender
			})
			.onConflictDoNothing()
			.returning({ eventId: sendQueue.eventId });
		const { eventId, roomId } = event;
		const ids = { transactionId, eventId, roomId, correlationId: makeMatrixCorrelationId(eventId) };
		afterCommit(async () => {
			logger.info(ids, queued.length === 0 ? 'message already queued' : 'message queued');
		});
	};
}
