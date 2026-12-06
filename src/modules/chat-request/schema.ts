import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

// Each `chat <email>` the bridge bot took, until the bridge opens the 1:1 or finds it cannot, and
// answers in the bot's direct chat. The address stays in the database only while its request
// waits, and goes with the request's link.
export const chatRequests = pgTable('chat_requests', {
	id: uuid('id').primaryKey().defaultRandom(),
	matrixUserId: text('matrix_user_id').notNull(),
	// The bridge bot's direct chat, where the answer goes.
	roomId: text('room_id').notNull(),
	// The link the chat goes through: the one that saw the address, or a guest link in the tenant
	// the address's domain belongs to.
	linkId: uuid('link_id')
		.notNull()
		.references(() => links.id, { onDelete: 'cascade' }),
	email: text('email').notNull(),
	attempts: integer('attempts').notNull().default(0),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
	requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
});
