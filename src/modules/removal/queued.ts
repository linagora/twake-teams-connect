import type { DatabaseHandle } from '../../infra/db.js';
import { botDirectChats } from '../bot/schema.js';
import { portalRooms } from '../bridging/schema.js';
import { bridgeRemoval } from './schema.js';

// Whether the bridge's removal is still to queue: no start queued it yet, and the bridge has a
// direct chat with a person or a portal room, which the removal tells and closes. The platform asks
// it of the database of a bridge it deletes, which may be older than the table that records the
// removal, so it reads that table only once the database holds it (#318).
export async function hasRemovalToQueue(database: DatabaseHandle): Promise<boolean> {
	const [table] = await database.sql<
		{ present: boolean }[]
	>`select to_regclass('bridge_removal') is not null as present`;
	if (table?.present === true && (await isRemovalQueued(database))) return false;
	const [chat] = await database.db
		.select({ roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.limit(1);
	if (chat !== undefined) return true;
	const [room] = await database.db
		.select({ roomId: portalRooms.roomId })
		.from(portalRooms)
		.limit(1);
	return room !== undefined;
}

async function isRemovalQueued(database: DatabaseHandle): Promise<boolean> {
	const [removal] = await database.db
		.select({ queuedAt: bridgeRemoval.queuedAt })
		.from(bridgeRemoval)
		.limit(1);
	return removal !== undefined;
}
