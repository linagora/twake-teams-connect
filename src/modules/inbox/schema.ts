import { sql } from 'drizzle-orm';
import { bigserial, index, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { CHANGE_TYPES, LIFECYCLE_EVENTS } from '../../product/port.js';
import { links } from '../link/schema.js';

export const INBOX_KINDS = ['notification', 'lifecycle'] as const;

export type InboxKind = (typeof INBOX_KINDS)[number];

// A notification's change type, or a lifecycle event.
const INBOX_EVENTS = [...CHANGE_TYPES, ...LIFECYCLE_EVENTS] as const;

// What Graph posted to the notification and lifecycle URLs, stored before the bridge answers. The
// resource names the chat and the message a notification is about. No message body comes with
// them.
export const inbox = pgTable(
	'inbox',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind', { enum: INBOX_KINDS }).notNull(),
		linkId: uuid('link_id')
			.notNull()
			.references(() => links.id, { onDelete: 'cascade' }),
		subscriptionId: text('subscription_id').notNull(),
		event: text('event', { enum: INBOX_EVENTS }).notNull(),
		resource: text('resource'),
		state: text('state', { enum: ['pending', 'done'] })
			.notNull()
			.default('pending'),
		receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		index('inbox_pending')
			.on(table.kind, table.id)
			.where(sql`state = 'pending'`)
	]
);
