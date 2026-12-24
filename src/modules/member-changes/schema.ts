import { bigserial, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { portalRooms } from '../bridging/schema.js';

// An invite of a person into a group's portal room, which adds them to the Teams chat, and a
// removal of a member, which removes them from it.
export const MEMBER_CHANGE_KINDS = ['addition', 'removal'] as const;

export type MemberChangeKind = (typeof MEMBER_CHANGE_KINDS)[number];

// Each invite and each removal that a linked internal user made in a group's portal room, which the
// bridge carries to the Teams chat through their link, queued once, keyed by its event id, in the
// transaction that applies its homeserver transaction. A change goes once Teams took it or it ended
// with a notice. The sender and the person it concerns are Matrix ids, which hold no address.
export const memberChanges = pgTable(
	'member_changes',
	{
		eventId: text('event_id').primaryKey(),
		// The order the bridge received the changes in, which those of a chat follow.
		position: bigserial('position', { mode: 'number' }),
		kind: text('kind', { enum: MEMBER_CHANGE_KINDS }).notNull(),
		roomId: text('room_id').notNull(),
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		// The internal user who invited or removed, whose link makes the change in Teams.
		matrixUserId: text('matrix_user_id').notNull(),
		// The Matrix user invited or removed: the ghost of a Teams user, or an internal user with a link.
		target: text('target').notNull(),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [index('member_changes_chats').on(table.teamsChatId, table.position)]
);
