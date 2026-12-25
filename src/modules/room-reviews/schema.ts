import { bigserial, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

// What asks for the review of a portal room: the link of one of its internal users ended, or a link
// started whose Teams account may have a ghost in it, or Teams refused the read of a message of its
// chat to a link, as it does to an account removed from the chat (#17).
export const ROOM_REVIEW_KINDS = ['link_ended', 'link_started', 'read_refused'] as const;

// Each review of a portal room that a change of links asks for, queued in the transaction that made
// the change, so that it survives a stop of the bridge and a failure of the homeserver or of Teams:
// a review tells who the room holds and who it should hold, which the homeserver and Teams answer,
// and is made again until it is done. One row for each room the change may reach, so that a pass
// goes through them as its time allows. The row names the room's chat and has no foreign key to it:
// a room that closes while a link's transaction queues its review would break that transaction by
// the row, and locking the rooms against it could deadlock with the closing, since a reaction the
// bridge set references both the link and the room. A review of a room that closed since ends at
// its turn, with nothing to review.
export const roomReviews = pgTable(
	'room_reviews',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind', { enum: ROOM_REVIEW_KINDS }).notNull(),
		teamsChatId: text('teams_chat_id').notNull(),
		// The internal user whose link ended, or who linked: the review reaches the rooms they are in,
		// or those where their Teams account has a ghost. For a read Teams refused, the user whose
		// link it refused, which the review does not read: it asks every link of the room's users.
		matrixUserId: text('matrix_user_id').notNull(),
		// The Teams account the link that started gave the user, lowercased, whose ghost the review
		// looks for; null for a link that ended.
		teamsUserId: text('teams_user_id'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [index('room_reviews_due').on(table.nextAttemptAt, table.id)]
);
