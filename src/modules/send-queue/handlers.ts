import { eq } from 'drizzle-orm';

import type { EventHandler } from '../../homeserver/transactions.js';
import { portalRooms } from '../bridging/schema.js';
import { sendQueue } from './schema.js';

// Queues each text message and emote of a portal room for its Teams chat, once, in the transaction
// that applies its homeserver transaction. The bridge's own events never come here: the
// transactions endpoint leaves out those of its bot and its ghosts.
export function makeSendQueueHandler(): EventHandler {
	return async (tx, event) => {
		if (event.kind === 'invite') return;
		const [room] = await tx
			.select({ teamsChatId: portalRooms.teamsChatId })
			.from(portalRooms)
			.where(eq(portalRooms.roomId, event.roomId));
		if (room === undefined) return;
		await tx
			.insert(sendQueue)
			.values({
				eventId: event.eventId,
				roomId: event.roomId,
				teamsChatId: room.teamsChatId,
				sender: event.sender
			})
			.onConflictDoNothing();
	};
}
