import { integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// The direct chats of the bridge bot: the rooms where a Matrix user gives it commands.
export const botDirectChats = pgTable('bot_direct_chats', {
	roomId: text('room_id').primaryKey(),
	userId: text('user_id').notNull(),
	openedAt: timestamp('opened_at', { withTimezone: true }).notNull().defaultNow()
});

// Each direct chat the bridge bot accepted, until it read whether the chat is encrypted, and opened
// an unencrypted one with its user if it is (#271).
export const botDirectChatChecks = pgTable('bot_direct_chat_checks', {
	roomId: text('room_id').primaryKey(),
	userId: text('user_id').notNull(),
	attempts: integer('attempts').notNull().default(0),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
	requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
});
