import { eq } from 'drizzle-orm';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { Logger } from '../../infra/logger.js';
import { portalRooms } from './schema.js';

export interface PortalRoomInviteDeps {
	readonly botUserId: string;
	readonly logger: Logger;
}

// Revokes every invite into a portal room that the bridge did not send, then the bridge bot says why
// in the room (#12): the bridge alone brings people into its rooms, the people of their Teams chat.
// Its own invites never come here: the transactions endpoint leaves out those of its bot and its
// ghosts. The power levels of a 1:1 opened before #12 still let its members invite. The bot's own
// invite is left to the bot, which declines it.
export function makePortalRoomInviteHandler(deps: PortalRoomInviteDeps): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind !== 'invite' || event.invitee === deps.botUserId) return;
		const { eventId, roomId } = event;
		const [room] = await tx
			.select({ roomId: portalRooms.roomId })
			.from(portalRooms)
			.where(eq(portalRooms.roomId, roomId));
		if (room === undefined) return;
		await enqueueHomeserverAction(tx, { kind: 'revokeInvite', roomId, invitee: event.invitee });
		afterCommit(async () => {
			deps.logger.info(
				{ transactionId, eventId, roomId },
				'invite into a portal room queued for revocation'
			);
		});
	};
}
