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

export const MESSAGE_DIRECTIONS = ['teams_to_matrix', 'matrix_to_teams'] as const;

export type MessageDirection = (typeof MESSAGE_DIRECTIONS)[number];

// The Matrix event each relayed Teams message became, and the Teams message each Matrix event the
// bridge sent became: a message already mapped is not relayed again, and the notification of the
// bridge's own send is told apart. Ids only: no message body.
export const messageMappings = pgTable(
	'message_mappings',
	{
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		teamsMessageId: text('teams_message_id').notNull(),
		eventId: text('event_id').notNull().unique(),
		direction: text('direction', { enum: MESSAGE_DIRECTIONS }).notNull().default('teams_to_matrix'),
		relayedAt: timestamp('relayed_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [primaryKey({ columns: [table.teamsChatId, table.teamsMessageId] })]
);

// Each image of a Teams message the bridge handled, by a digest of its hosted content's id, which
// holds where Teams keeps the image: the event it became, or null when it did not cross and the
// bridge bot said so. A message Teams updates, as it did when a pasted image came after its
// message, or as a reaction does, then shows only its images not handled yet.
export const relayedImages = pgTable(
	'relayed_images',
	{
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		teamsMessageId: text('teams_message_id').notNull(),
		imageKey: text('image_key').notNull(),
		eventId: text('event_id'),
		handledAt: timestamp('handled_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [primaryKey({ columns: [table.teamsChatId, table.teamsMessageId, table.imageKey] })]
);
