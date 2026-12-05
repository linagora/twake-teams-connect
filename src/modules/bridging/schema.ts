import { pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';

import { CHAT_TYPES } from '../../product/port.js';

// The portal room of each Teams chat the bridge bridges, recorded as soon as the homeserver
// created it.
export const portalRooms = pgTable('portal_rooms', {
	teamsChatId: text('teams_chat_id').primaryKey(),
	roomId: text('room_id').notNull().unique(),
	chatType: text('chat_type', { enum: CHAT_TYPES }).notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
});

// The Matrix event each relayed Teams message became: a message already mapped is not relayed
// again. Ids only: no message body.
export const messageMappings = pgTable(
	'message_mappings',
	{
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		teamsMessageId: text('teams_message_id').notNull(),
		eventId: text('event_id').notNull().unique(),
		relayedAt: timestamp('relayed_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [primaryKey({ columns: [table.teamsChatId, table.teamsMessageId] })]
);
