import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

// Each file URL: a hash of its secret, the media it serves, the event and the portal room it was
// made for, and when it expires; never the secret, the file's name or its bytes (ADR 0008). An
// event has one URL, whose secret each attempt of its send replaces: an attempt that went no
// further gave its URL to no one.
export const fileUrls = pgTable('file_urls', {
	id: uuid('id').primaryKey().defaultRandom(),
	secretHash: text('secret_hash').notNull().unique(),
	eventId: text('event_id').notNull().unique(),
	roomId: text('room_id').notNull(),
	contentUri: text('content_uri').notNull(),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});
