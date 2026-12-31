import { sql } from 'drizzle-orm';
import {
	bigint,
	date,
	index,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';

import { LINK_KINDS } from '../../notices.js';
import { CHAT_TYPES } from '../../product/port.js';
import { links } from '../link/schema.js';

// The portal room of each Teams chat the bridge bridges, recorded as soon as the homeserver
// created it.
export const portalRooms = pgTable(
	'portal_rooms',
	{
		teamsChatId: text('teams_chat_id').primaryKey(),
		roomId: text('room_id').notNull().unique(),
		chatType: text('chat_type', { enum: CHAT_TYPES }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		// When the chat's recent messages were posted in the room, found none to post, or stopped, as
		// once the internal user wrote there (#98); null while a room a message of that history opened
		// waits for the rest of it. A room inserted without it, as by a bridge of the build before, has
		// none to post.
		historyImportedAt: timestamp('history_imported_at', { withTimezone: true }).defaultNow(),
		// When the room's opening notice settled: the bridge bot posted it, met a refusal for good, or
		// stopped, as once the internal user wrote there first (#11); null while the room waits for it. A
		// room inserted without it, as by a bridge of the build before, gets none, since it would come
		// after the room's messages.
		openingNoticeSettledAt: timestamp('opening_notice_settled_at', {
			withTimezone: true
		}).defaultNow(),
		// When the bridge found the room encrypted, after which it relays the room no more (#12); null
		// while the room stays unencrypted.
		encryptedAt: timestamp('encrypted_at', { withTimezone: true }),
		// A 1:1's internal user, the kind and tenant of their Teams account in the chat, and the Teams
		// user without a link the chat is with, lowercased since Entra's ids come in any case: the room
		// of a licensed account's 1:1 points to the room of a guest account's 1:1 with the same Teams
		// user (#40). Null for a group's room, and for a 1:1's the bridge opened before #40.
		internalUserId: text('internal_user_id'),
		accountKind: text('account_kind', { enum: LINK_KINDS }),
		accountTenantId: uuid('account_tenant_id'),
		teamsUserId: text('teams_user_id'),
		// The tenant of that Teams user, lowercased, where a guest account of the internal user reaches
		// them (#591). Null as the user is, and for a 1:1's the bridge opened before it was kept, until
		// the next message that finds the room.
		teamsTenantId: text('teams_tenant_id'),
		// The room of a guest account's 1:1 the bridge bot pointed this room to, once (#40).
		pointedRoomId: text('pointed_room_id'),
		// When the ghost that created a 1:1's room gave the bridge bot the room's power, to leave it for
		// the internal user whose link started (#17): the bot then reads the room's events and holds
		// its power, which the ghost did. Null while the ghost that created the room holds it, and for
		// a group's room, which the bot created.
		handedToBotAt: timestamp('handed_to_bot_at', { withTimezone: true }),
		// The moment up to which the bridge read what changed in the chat, beside the notifications: an
		// edit or a deletion that Graph never notified is looked for from there, once a day; null before
		// the first read, which looks for them from the room's opening.
		changesReadUntil: timestamp('changes_read_until', { withTimezone: true }),
		// The last UTC day the bridge copied images or files of the chat to the homeserver, and the bytes
		// it copied that day, which a day bounds (daily-copies.ts); null before the first.
		copiedOn: date('copied_on'),
		copiedBytes: bigint('copied_bytes', { mode: 'number' })
	},
	(table) => [index('portal_rooms_one_on_one_members').on(table.internalUserId, table.teamsUserId)]
);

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
		relayedAt: timestamp('relayed_at', { withTimezone: true }).notNull().defaultNow(),
		// When the portal room's events of a Teams message its writer deleted were redacted, so that
		// they are redacted once; null for a message that shows.
		redactedAt: timestamp('redacted_at', { withTimezone: true }),
		// The edit time Teams gave of the last edit the bridge handled of a Teams message it relayed,
		// so that each edit is handled once; null before the first.
		handledEditAt: timestamp('handled_edit_at', { withTimezone: true })
	},
	(table) => [
		primaryKey({ columns: [table.teamsChatId, table.teamsMessageId] }),
		index('message_mappings_relayed').on(table.relayedAt),
		// The purge looks every ten minutes for the few messages deleted a month ago.
		index('message_mappings_redacted')
			.on(table.redactedAt)
			.where(sql`redacted_at is not null`)
	]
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
	(table) => [
		primaryKey({ columns: [table.teamsChatId, table.teamsMessageId, table.imageKey] }),
		index('relayed_images_handled').on(table.handledAt)
	]
);

// Each reaction an internal user set in a portal room that the bridge set in Teams, by its event:
// the event it annotates, the Teams message and the reaction's type, which taking the reaction back
// names again, since a redacted event keeps no key.
export const sentReactions = pgTable(
	'sent_reactions',
	{
		eventId: text('event_id').primaryKey(),
		relatesTo: text('relates_to').notNull(),
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		teamsMessageId: text('teams_message_id').notNull(),
		// The link whose account set it, which alone may take it back.
		linkId: uuid('link_id')
			.notNull()
			.references(() => links.id, { onDelete: 'cascade' }),
		reactionType: text('reaction_type').notNull(),
		sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		// Every notified message looks up the reactions the bridge set to it.
		index('sent_reactions_messages').on(table.teamsChatId, table.teamsMessageId),
		index('sent_reactions_sent').on(table.sentAt)
	]
);

// Each reaction of a Teams user the portal room shows, as that user's ghost's m.reaction: who set
// it, a digest of its key, and the event it became. A reaction Teams no longer lists is redacted,
// and its row goes with it.
export const relayedReactions = pgTable(
	'relayed_reactions',
	{
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		teamsMessageId: text('teams_message_id').notNull(),
		teamsUserId: text('teams_user_id').notNull(),
		reactionKey: text('reaction_key').notNull(),
		eventId: text('event_id').notNull(),
		relayedAt: timestamp('relayed_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({
			columns: [table.teamsChatId, table.teamsMessageId, table.teamsUserId, table.reactionKey]
		}),
		index('relayed_reactions_relayed').on(table.relayedAt)
	]
);
