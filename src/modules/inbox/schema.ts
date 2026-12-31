import { sql } from 'drizzle-orm';
import { bigserial, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { CHANGE_TYPES, LIFECYCLE_EVENTS } from '../../product/port.js';
import { links } from '../link/schema.js';

export const INBOX_KINDS = ['notification', 'lifecycle'] as const;

export type InboxKind = (typeof INBOX_KINDS)[number];

// A notification's change type, a lifecycle event, or a chat a new link's read found recent, whose
// portal room it asks for (#38), which names no message.
export const RECENT_CHAT_EVENT = 'recent_chat';
const INBOX_EVENTS = [...CHANGE_TYPES, ...LIFECYCLE_EVENTS, RECENT_CHAT_EVENT] as const;

// What Graph posted to the notification and lifecycle URLs, stored before the bridge answers. A
// notification's resource names the message it is about, without the message's body; the chat and
// the message are read from it. A catch-up stores what it read as a notification of its own, with
// neither a subscription nor a resource. The inbox worker takes the notifications of each chat in
// the order they came, and an entry it could not handle waits for its next attempt.
export const inbox = pgTable(
	'inbox',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind', { enum: INBOX_KINDS }).notNull(),
		linkId: uuid('link_id')
			.notNull()
			.references(() => links.id, { onDelete: 'cascade' }),
		subscriptionId: text('subscription_id'),
		event: text('event', { enum: INBOX_EVENTS }).notNull(),
		resource: text('resource'),
		chatId: text('chat_id'),
		messageId: text('message_id'),
		state: text('state', { enum: ['pending', 'done', 'failed'] })
			.notNull()
			.default('pending'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
		// When a call to Teams first failed for it, from which its retry bounds count.
		teamsFailedAt: timestamp('teams_failed_at', { withTimezone: true }),
		// The runs on it that began and did not return, since the last one that did: a run that ends with
		// the process records nothing else, so each is counted before its work starts.
		interruptedRuns: integer('interrupted_runs').notNull().default(0)
	},
	(table) => [
		index('inbox_pending')
			.on(table.kind, table.id)
			.where(sql`state = 'pending'`),
		index('inbox_pending_chats')
			.on(table.chatId, table.id)
			.where(sql`state = 'pending'`),
		index('inbox_received').on(table.receivedAt)
	]
);
