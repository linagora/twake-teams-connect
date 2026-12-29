import { desc, eq } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { botDirectChats } from './schema.js';

// The latest direct chat the user opened with the bridge bot, or null when they opened none. The bot
// records a direct chat as it accepts its invite, and keeps it when its user leaves.
export async function findLatestDirectChatId(
	tx: DatabaseTransaction,
	userId: string
): Promise<string | null> {
	const [chat] = await tx
		.select({ roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.where(eq(botDirectChats.userId, userId))
		.orderBy(desc(botDirectChats.openedAt))
		.limit(1);
	return chat?.roomId ?? null;
}

// Whether the room is a direct chat with the bridge bot, whoever opened it.
export async function isDirectChat(tx: DatabaseTransaction, roomId: string): Promise<boolean> {
	const [chat] = await tx
		.select({ roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.where(eq(botDirectChats.roomId, roomId))
		.limit(1);
	return chat !== undefined;
}
