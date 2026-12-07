import { sql } from 'drizzle-orm';
import { bigserial, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { portalRooms } from '../bridging/schema.js';

// unknown: the send may have reached the chat, Teams having failed or its answer not having come.
export const SEND_STATES = ['pending', 'sending', 'sent', 'failed', 'unknown'] as const;

export type SendState = (typeof SEND_STATES)[number];

// What an entry carries to Teams: a message, a reaction, or the taking back of one.
export const SEND_KINDS = ['message', 'reaction', 'reaction_removal'] as const;

export type SendKind = (typeof SEND_KINDS)[number];

// Each Matrix message of a portal room the bridge sends to Teams, and each reaction set or taken
// back there, queued once, keyed by its event id, in the transaction that applies its homeserver
// transaction. No message body: the text is read again from the homeserver when it is sent. A
// message's entry turns sending before the call to Teams, and is never sent again from there,
// unless Teams throttled the send or it stayed in the bridge: Teams makes a new message of each send.
export const sendQueue = pgTable(
	'send_queue',
	{
		eventId: text('event_id').primaryKey(),
		// The order the bridge received the events in, which the sends of a chat follow.
		position: bigserial('position', { mode: 'number' }),
		roomId: text('room_id').notNull(),
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		kind: text('kind', { enum: SEND_KINDS }).notNull().default('message'),
		// For a reaction, or its taking back, the event it annotates, which its notices answer.
		annotatedEventId: text('annotated_event_id'),
		sender: text('sender').notNull(),
		state: text('state', { enum: SEND_STATES }).notNull().default('pending'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		index('send_queue_pending_chats')
			.on(table.teamsChatId, table.position)
			.where(sql`state = 'pending'`)
	]
);
