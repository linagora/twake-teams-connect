import { pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// The direct chats of the bridge bot: the rooms where a Matrix user gives it commands.
export const botDirectChats = pgTable('bot_direct_chats', {
	roomId: text('room_id').primaryKey(),
	userId: text('user_id').notNull(),
	openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow()
});
