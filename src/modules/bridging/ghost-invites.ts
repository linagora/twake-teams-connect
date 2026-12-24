import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { EventHandler } from '../../homeserver/transactions.js';
import type { Logger } from '../../infra/logger.js';
import { findLatestDirectChatId } from '../bot/direct-chats.js';
import { isPortalRoom } from './portal-room.js';

export interface GhostInviteDeps {
	readonly botUserId: string;
	readonly isBridgeUser: (userId: string) => boolean;
	readonly logger: Logger;
}

// A ghost stands for its Teams user in the portal rooms of their chats alone: invited into a room
// the bridge did not create, a direct chat included, it declines, and the bridge bot tells the
// inviter, in their latest direct chat with it, to write to a Teams user with the chat command
// (#12). An inviter who never opened a direct chat with the bot gets no notice. An invite into a
// portal room is the member change handler's, which revokes it or has the Teams chat follow it
// (member-changes/handlers.ts).
export function makeGhostInviteHandler(deps: GhostInviteDeps): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind !== 'invite') return;
		const { eventId, roomId, invitee, sender } = event;
		// The bridge's users are its bot, which handles its own invites, and its ghosts.
		const isGhost = invitee !== deps.botUserId && deps.isBridgeUser(invitee);
		if (!isGhost || (await isPortalRoom(tx, roomId))) return;
		await enqueueHomeserverAction(tx, { kind: 'declineInvite', roomId, invitee });
		const directChatId = await findLatestDirectChatId(tx, sender);
		if (directChatId !== null) {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId: directChatId,
				notice: { kind: 'ghostInviteDeclined' },
				audience: { kind: 'person', matrixUserId: sender }
			});
		}
		afterCommit(async () => {
			deps.logger.info(
				{ transactionId, eventId, roomId, noticed: directChatId !== null },
				'invite of a ghost queued for decline'
			);
		});
	};
}
