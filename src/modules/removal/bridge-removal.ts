import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { botDirectChats } from '../bot/schema.js';
import { endLinks } from '../link/ends.js';
import type { EndedSubscription } from '../subscription/calls.js';

export interface BridgeRemovalDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly deleteEndedSubscriptions: (ended: readonly EndedSubscription[]) => Promise<void>;
}

// At the start of a bridge that is being removed, before it takes any request: every link ends,
// whatever the allowlist says, as an unlink does, and the bridge bot tells each internal user it
// has a direct chat with, linked or not, that the bridge is removed, then leaves each of its direct
// chats, once the homeserver outbox runs. The subscriptions go at Graph before the bridge is ready,
// so that a bridge stopped once ready, as the platform stops the one it deletes, cuts none of
// their deletions short (#318).
export async function queueBridgeRemoval(deps: BridgeRemovalDeps): Promise<void> {
	const { ended, people } = await deps.database.db.transaction(async (tx) => {
		const endedLinks = await endLinks(tx, undefined);
		const chats = await tx
			.select({ roomId: botDirectChats.roomId, userId: botDirectChats.userId })
			.from(botDirectChats)
			.orderBy(botDirectChats.openedAt);
		// Oldest first: a user's later chat replaces their earlier one, where the notice goes.
		const latestChatIds = new Map(chats.map(({ userId, roomId }) => [userId, roomId]));
		for (const roomId of latestChatIds.values()) {
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId,
				notice: { kind: 'bridgeRemoved' }
			});
		}
		// The outbox runs a room's calls in the order they were queued: each leave comes after the
		// notice of its chat.
		for (const { roomId } of chats) {
			await enqueueHomeserverAction(tx, { kind: 'leave', roomId });
		}
		return { ended: endedLinks, people: latestChatIds.size };
	});
	deps.logger.info({ links: ended.links.length, people }, 'bridge removal queued');
	await deps.deleteEndedSubscriptions(ended.subscriptions);
}
