import { sql } from 'drizzle-orm';
import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

// Each link's catch-up. The cursor is the moment up to which what the link's chats said reached
// the inbox, from the time of linking on. A read in progress keeps the end of its period and the
// chats it has yet to read, so that a pass that stops halfway leaves the next one to go on. The
// reconciliation comes once its interval has passed since the cursor; nextAttemptAt brings the
// next pass sooner, or puts it off after a failure, from which the retry bounds count as for a
// subscription.
export const catchUps = pgTable('catch_ups', {
	linkId: uuid('link_id')
		.primaryKey()
		.references(() => links.id, { onDelete: 'cascade' }),
	cursor: timestamp('cursor', { withTimezone: true }).notNull().defaultNow(),
	readingUntil: timestamp('reading_until', { withTimezone: true }),
	chatsToRead: text('chats_to_read')
		.array()
		.notNull()
		.default(sql`'{}'::text[]`),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
	attempts: integer('attempts').notNull().default(0),
	teamsFailedAt: timestamp('teams_failed_at', { withTimezone: true })
});
