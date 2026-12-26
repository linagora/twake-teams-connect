import { sql } from 'drizzle-orm';
import { bigserial, check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { portalRooms } from '../bridging/schema.js';

// An invite of a person into a group's portal room, which adds them to the Teams chat, and a
// removal of a member, which removes them from it. The addition of a person an `add` names by
// address (#436) is an addition too, and shares the chat's queue with the invites.
export const MEMBER_CHANGE_KINDS = ['addition', 'removal'] as const;

export type MemberChangeKind = (typeof MEMBER_CHANGE_KINDS)[number];

// Each invite and each removal that a linked internal user made in a group's portal room, which the
// bridge carries to the Teams chat through their link, queued once, keyed by its event id, in the
// transaction that applies its homeserver transaction; and each addition an `add` asked, which the
// bridge carries through the link that reaches the group's chat. A change goes once Teams took it or
// it ended with a notice. The sender and the person it concerns are Matrix ids, which hold no
// address, but for an addition by address, whose person is named by the address the sender gave,
// which waits here until the addition ends, with the direct chat its answer goes to.
export const memberChanges = pgTable(
	'member_changes',
	{
		// The event that made the change: the invite, the removal, or the message of the internal user's
		// that asked for the addition.
		eventId: text('event_id').primaryKey(),
		// The order the bridge received the changes in, which those of a chat follow.
		position: bigserial('position', { mode: 'number' }),
		kind: text('kind', { enum: MEMBER_CHANGE_KINDS }).notNull(),
		roomId: text('room_id').notNull(),
		teamsChatId: text('teams_chat_id')
			.notNull()
			.references(() => portalRooms.teamsChatId, { onDelete: 'cascade' }),
		// The internal user who invited or removed, or asked for the addition, whose link makes the
		// change in Teams.
		matrixUserId: text('matrix_user_id').notNull(),
		// The Matrix user invited or removed: the ghost of a Teams user, or an internal user with a link.
		// Null for an addition by address, which names `email`.
		target: text('target'),
		// The address of the person an `add` names, as its sender typed it; null for any other change.
		email: text('email'),
		// The bridge bot's direct chat where an addition by address is answered; null for any other
		// change, which answers in the room.
		answerRoomId: text('answer_room_id'),
		// When the bridge first called Teams to add the person, so that an attempt that finds them in the
		// chat afterwards, as one whose answer was lost, tells it added them and not that they were
		// there already; null until then.
		calledAt: timestamp('called_at', { withTimezone: true }),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		queuedAt: timestamp('queued_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		index('member_changes_chats').on(table.teamsChatId, table.position),
		// A change concerns a Matrix user, or an address with the chat its answer goes to.
		check(
			'member_changes_one_target',
			sql`(${table.target} is not null and ${table.email} is null and ${table.answerRoomId} is null) or (${table.target} is null and ${table.email} is not null and ${table.answerRoomId} is not null)`
		)
	]
);

// What queues the addition of a person an `add` names: the portal room of the group, its Teams chat,
// the internal user, the address, and where to answer.
export interface AdditionByAddress {
	readonly eventId: string;
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly matrixUserId: string;
	readonly email: string;
	readonly answerRoomId: string;
}
