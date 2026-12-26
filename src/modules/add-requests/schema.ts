import { integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Each `add <email>` the bridge bot took, until the add request worker lists the groups the internal
// user is in and ends it: it answers that they are in none, queues the addition where they are in
// one, or asks which of several. The address stays in the database only while its request waits.
export const addRequests = pgTable('add_requests', {
	id: uuid('id').primaryKey().defaultRandom(),
	// The command's event, which keys the member change that one group takes, so that a command the
	// homeserver delivers again queues one request.
	eventId: text('event_id').notNull().unique(),
	matrixUserId: text('matrix_user_id').notNull(),
	// The bridge bot's direct chat where the command was typed, and where the answer goes.
	roomId: text('room_id').notNull(),
	email: text('email').notNull(),
	attempts: integer('attempts').notNull().default(0),
	nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
	requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow()
});

// The question the bridge bot asked in a direct chat, one at a time, the last: the address, and the
// portal rooms of the groups in the order the question listed them, so that the number that answers
// means the group its person read whatever rooms opened or closed since. It ends with the answer,
// with another command of the chat, or once its time is over, and goes with the address then.
export const addQuestions = pgTable('add_questions', {
	roomId: text('room_id').primaryKey(),
	matrixUserId: text('matrix_user_id').notNull(),
	email: text('email').notNull(),
	rooms: text('rooms').array().notNull(),
	askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow()
});
