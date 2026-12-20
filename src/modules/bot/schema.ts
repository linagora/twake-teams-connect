import { integer, pgTable, primaryKey, text, timestamp, uuid } from 'drizzle-orm/pg-core';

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

// What the bridge bot offered an internal user on its own initiative (#37): a row for each tenant
// whose sign-in URL it wrote them. endedAt: when the allowlist stopped naming the tenant for the
// user, so that naming it again offers it again. A user with a row, ended or not, is one the bot
// offered a sign-in URL before, which a later offer says.
export const signInOffers = pgTable(
	'sign_in_offers',
	{
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		offeredAt: timestamp('offered_at', { withTimezone: true }).notNull().defaultNow(),
		endedAt: timestamp('ended_at', { withTimezone: true })
	},
	(table) => [primaryKey({ columns: [table.matrixUserId, table.tenantId] })]
);
