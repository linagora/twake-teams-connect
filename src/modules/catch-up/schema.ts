import { sql } from 'drizzle-orm';
import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

// Why a catch-up reads before the reconciliation: a link's first subscription, one created again
// after Graph removed or let expire the one before, or a bridge that starts after a long stop.
const CATCH_UP_REQUEST_REASONS = ['linking', 'resubscription', 'restart'] as const;
export type CatchUpRequestReason = (typeof CATCH_UP_REQUEST_REASONS)[number];

const CATCH_UP_REASONS = ['reconciliation', ...CATCH_UP_REQUEST_REASONS] as const;
export type CatchUpReason = (typeof CATCH_UP_REASONS)[number];

// Each link's catch-up. The cursor is the moment up to which what the link's chats said reached
// the inbox, from the time of linking on. A read in progress keeps the end of its period, the
// chats it has yet to read and its reason, so that a pass that stops halfway leaves the next one
// to go on. The reconciliation comes once its interval has passed since the last one started, or
// since the link before the first; a request brings the next read sooner, and nextAttemptAt also
// puts it off after a failure, from which the retry bounds count as for a subscription. A request
// that comes after a read started is left to the next read: the request and the end of a read's
// period are by the database's clock. A reconciliation also leaves the portal rooms of the link's
// chats to be read for the changes that brought no message (room-changes.ts), by their chats.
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
	readingReason: text('reading_reason', { enum: CATCH_UP_REASONS }),
	requestReason: text('request_reason', { enum: CATCH_UP_REQUEST_REASONS }),
	requestedAt: timestamp('requested_at', { withTimezone: true }),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
	attempts: integer('attempts').notNull().default(0),
	teamsFailedAt: timestamp('teams_failed_at', { withTimezone: true }),
	reconciledAt: timestamp('reconciled_at', { withTimezone: true }).notNull().defaultNow(),
	roomsToRead: text('rooms_to_read')
		.array()
		.notNull()
		.default(sql`'{}'::text[]`)
});
