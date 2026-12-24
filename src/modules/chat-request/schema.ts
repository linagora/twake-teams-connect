import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

// Each `chat <email> [<email> ...]` the bridge bot took, until the bridge opens the 1:1 or the group
// chat or finds it cannot, and answers in the bot's direct chat. The addresses stay in the database
// only while their request waits, and go with the request's link.
export const chatRequests = pgTable('chat_requests', {
	id: uuid('id').primaryKey().defaultRandom(),
	matrixUserId: text('matrix_user_id').notNull(),
	// The bridge bot's direct chat, where the answer goes.
	roomId: text('room_id').notNull(),
	// The link the chat goes through: the one that reaches every address, by a chat in which it saw
	// the person or by a guest link in the tenant the address's domain belongs to.
	linkId: uuid('link_id')
		.notNull()
		.references(() => links.id, { onDelete: 'cascade' }),
	// The addresses as the user typed them, once each: one asks a 1:1, several a group chat.
	emails: text('emails').array().notNull(),
	// The group chat Teams opened for the request, once it gave its id: an attempt that finds it does
	// not open another, as a second call may open a second chat (Create chat, updated 2025-12-03,
	// read 2026-12-24, gives back an existing chat for a 1:1 only).
	teamsChatId: text('teams_chat_id'),
	attempts: integer('attempts').notNull().default(0),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
	requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
});
