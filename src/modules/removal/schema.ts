import { boolean, pgTable, timestamp } from 'drizzle-orm/pg-core';

// The bridge's removal, once its start as being removed queued what ends its links and closes its
// rooms (#318): the start that finds the row queues nothing more, so that a removal run again, as
// after a failure of the platform's deletion, tells no one twice. The key is constant: the table
// holds one row at most.
export const bridgeRemoval = pgTable('bridge_removal', {
	id: boolean('id').primaryKey().default(true),
	queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
});
