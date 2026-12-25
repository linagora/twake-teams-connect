import { bigserial, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { portalRooms } from '../bridging/schema.js';

// What asks for the review of a portal room: the link of one of its internal users ended (#17).
export const ROOM_REVIEW_KINDS = ['link_ended'] as const;

// Each review of a portal room that a change of links asks for, queued in the transaction that made
// the change, so that it survives a stop of the bridge and a failure of the homeserver or of Teams:
// a review tells who the room holds and who it should hold, which the homeserver and Teams answer,
// and is made again until it is done. One row for each room the change may reach, so that a pass
// goes through them as its time allows. The row goes with its room, which a closing deletes.
export const roomReviews = pgTable(
	'room_reviews',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind', { enum: ROOM_REVIEW_KINDS }).notNull(),
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		// The internal user whose link ended: the review reaches the rooms they are in.
		matrixUserId: text('matrix_user_id').notNull(),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [index('room_reviews_due').on(table.nextAttemptAt, table.id)]
);
