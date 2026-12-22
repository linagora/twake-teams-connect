import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { botDirectChatChecks, botDirectChats } from '../bot/schema.js';
import { portalRooms } from '../bridging/schema.js';
import { endLinks } from '../link/ends.js';
import type { EndedSubscription } from '../subscription/calls.js';
import { bridgeRemoval } from './schema.js';

export interface BridgeRemovalDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly deleteEndedSubscriptions: (ended: readonly EndedSubscription[]) => Promise<void>;
}

// How many people the removal tells, and how many rooms it closes.
interface RemovalCounts {
	readonly people: number;
	readonly rooms: number;
}

// At the start of a bridge that is being removed, before it takes any request: every link ends,
// whatever the allowlist says, as an unlink does, and, once the homeserver outbox runs, the bridge
// bot tells each internal user it has a direct chat with, linked or not, that the bridge is
// removed, and says in each portal room that it no longer crosses; then the ghosts and the bot
// leave the rooms, the bot's direct chats too, and the rooms stay with the internal users. The
// notices and the leaves commit in one transaction with a row that says so, so that a start that
// finds the row, as when the platform runs a deletion again, queues none again and leaves the
// outbox to send what is left. The subscriptions go at Graph before the bridge is ready, so that a
// bridge stopped once ready, as the platform stops the one it deletes, cuts none of their deletions
// short (#318).
export async function queueBridgeRemoval(deps: BridgeRemovalDeps): Promise<void> {
	const { ended, queued } = await deps.database.db.transaction(async (tx) => {
		const endedLinks = await endLinks(tx, undefined);
		const [first] = await tx
			.insert(bridgeRemoval)
			.values({})
			.onConflictDoNothing()
			.returning({ queuedAt: bridgeRemoval.queuedAt });
		return {
			ended: endedLinks,
			queued: first === undefined ? null : await queueCalls(tx)
		};
	});
	deps.logger.info(
		{ links: ended.links.length, people: queued?.people ?? 0, rooms: queued?.rooms ?? 0 },
		queued === null ? 'bridge removal already queued' : 'bridge removal queued'
	);
	await deps.deleteEndedSubscriptions(ended.subscriptions);
}

async function queueCalls(tx: DatabaseTransaction): Promise<RemovalCounts> {
	const chats = await tx
		.select({ roomId: botDirectChats.roomId, userId: botDirectChats.userId })
		.from(botDirectChats)
		.orderBy(botDirectChats.openedAt);
	// Oldest first: a user's later chat replaces their earlier one, where the notice goes.
	const latestChatIds = new Map(chats.map(({ userId, roomId }) => [userId, roomId]));
	for (const [userId, roomId] of latestChatIds) {
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId,
			notice: { kind: 'bridgeRemoved' },
			audience: { kind: 'person', matrixUserId: userId }
		});
	}
	// The outbox runs a room's calls in the order they were queued: each leave comes after the notice
	// of its chat.
	for (const { roomId } of chats) {
		await enqueueHomeserverAction(tx, { kind: 'leave', roomId });
	}
	// The check of a chat, which opens a new chat for an encrypted one, has no use for a chat the bot
	// leaves, and the new chat would come after the removal.
	await tx.delete(botDirectChatChecks);
	// A portal room says it no longer crosses, then its ghosts leave, then the bot, which reads the
	// ghosts while it is in the room.
	const rooms = await tx.select({ roomId: portalRooms.roomId }).from(portalRooms);
	for (const { roomId } of rooms) {
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId,
			notice: { kind: 'portalRoomUnbridged' },
			audience: { kind: 'room' }
		});
		await enqueueHomeserverAction(tx, { kind: 'leaveGhosts', roomId });
		await enqueueHomeserverAction(tx, { kind: 'leave', roomId });
	}
	return { people: latestChatIds.size, rooms: rooms.length };
}
