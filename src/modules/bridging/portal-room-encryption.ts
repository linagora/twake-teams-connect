import type { EventHandler } from '../../homeserver/transactions.js';
import type { Logger } from '../../infra/logger.js';
import { saveRoomEncrypted } from './portal-room.js';

// A portal room that a member whose power level allows it encrypted, the bridge relays no more,
// which its bot says once (#12). A room the homeserver encrypted as it created it, the bridge finds
// encrypted as it opens the room, from the room's state.
export function makePortalRoomEncryptionHandler(logger: Logger): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind !== 'encryption') return;
		const { eventId, roomId } = event;
		if (!(await saveRoomEncrypted(tx, roomId))) return;
		afterCommit(async () => {
			logger.info({ transactionId, eventId, roomId }, 'portal room encrypted, relay stopped');
		});
	};
}
