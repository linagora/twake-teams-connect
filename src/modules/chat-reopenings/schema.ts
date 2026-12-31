import { bigserial, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { links } from '../link/schema.js';

// The chats the bridge bot last offered to reopen in its direct chat with a person: their portal
// rooms, in the order the offer listed them, so that a number means the chat the person read whatever
// rooms opened or closed since; and the person's own words for the two messages, by the events of the
// direct chat that hold them, since the database holds no message body, or null for the bridge's. It
// ends once the person confirms it, or once its time is over, and a later one replaces it.
export const reopenOffers = pgTable('reopen_offers', {
	roomId: text('room_id').primaryKey(),
	matrixUserId: text('matrix_user_id').notNull(),
	rooms: text('rooms').array().notNull(),
	newWordsEventId: text('new_words_event_id'),
	oldWordsEventId: text('old_words_event_id'),
	offeredAt: timestamp('offered_at', { withTimezone: true }).notNull().defaultNow()
});

// How a chat's reopening ended: open, with its first message in Teams; not open; or open, while its
// first message did not reach Teams, or may not have.
export const REOPENING_OUTCOMES = ['reopened', 'not_opened', 'not_told'] as const;

export type ReopeningOutcome = (typeof REOPENING_OUTCOMES)[number];

// Each 1:1 of a licensed account that the person asked to have again through a guest account, until
// the bridge bot answers the whole request, once none of its chats waits.
export const chatReopenings = pgTable(
	'chat_reopenings',
	{
		// The order the offer listed the chats in.
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		// The request, which the person confirmed once for all its chats.
		requestId: uuid('request_id').notNull(),
		matrixUserId: text('matrix_user_id').notNull(),
		// The bridge bot's direct chat, which holds the person's own words, and where the answer goes.
		roomId: text('room_id').notNull(),
		// The guest link the chat goes on through, whose end ends the reopening.
		linkId: uuid('link_id')
			.notNull()
			.references(() => links.id, { onDelete: 'cascade' }),
		// The Teams user the chat is with, in the link's tenant, and the portal room of the licensed
		// account's chat with them.
		teamsUserId: text('teams_user_id').notNull(),
		oldRoomId: text('old_room_id').notNull(),
		newWordsEventId: text('new_words_event_id'),
		oldWordsEventId: text('old_words_event_id'),
		// How far the reopening went: the portal room of the chat it opened, then the event of the first
		// message there, and when the homeserver took it. The send queue tells whether it reached Teams.
		newRoomId: text('new_room_id'),
		messageEventId: text('message_event_id'),
		messageWrittenAt: timestamp('message_written_at', { withTimezone: true }),
		// Null while the reopening goes on.
		outcome: text('outcome', { enum: REOPENING_OUTCOMES }),
		// The failed attempts of the step the reopening is at.
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		index('chat_reopenings_request').on(table.requestId),
		index('chat_reopenings_person').on(table.matrixUserId)
	]
);
