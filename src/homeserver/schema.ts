import { sql } from 'drizzle-orm';
import {
	bigserial,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';

// The homeserver transactions already applied. A transaction's id commits in the same database
// transaction as its effects, so a transaction the homeserver resends changes nothing. The digest of
// its events' ids tells it from a new one that a homeserver restored from a backup gives the same id:
// it is null for a transaction applied before the bridge kept it, which its id alone names.
export const homeserverTransactions = pgTable(
	'homeserver_transactions',
	{
		id: text('id').primaryKey(),
		eventsDigest: text('events_digest'),
		appliedAt: timestamp('applied_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [index('homeserver_transactions_applied').on(table.appliedAt)]
);

// The calls to the homeserver that applied transactions decided, run in id order in each room by
// the relay. A notice keeps its key and parameters, rendered from the catalogue when it is sent,
// the person it speaks to, if it speaks to one, and the event it answers, if any; an invite to
// revoke, or that a ghost declines, keeps its invitee, and a person to take out of a room too.
export const homeserverOutbox = pgTable(
	'homeserver_outbox',
	{
		id: bigserial('id', { mode: 'number' }).primaryKey(),
		kind: text('kind', {
			enum: [
				'join',
				'leave',
				'notice',
				'portalRoomNotice',
				'revokeInvite',
				'declineInvite',
				'leaveGhosts',
				'removeFromRoom'
			]
		}).notNull(),
		roomId: text('room_id').notNull(),
		notice: jsonb('notice'),
		// The Matrix user a notice speaks to; none for a notice that speaks to the whole room, and for
		// the notices queued before the audience was kept.
		noticeFor: text('notice_for'),
		inReplyTo: text('in_reply_to'),
		invitee: text('invitee'),
		matrixTransactionId: uuid('matrix_transaction_id').notNull().defaultRandom(),
		state: text('state', { enum: ['pending', 'done', 'failed'] })
			.notNull()
			.default('pending'),
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		finishedAt: timestamp('finished_at', { withTimezone: true })
	},
	(table) => [
		index('homeserver_outbox_pending_rooms')
			.on(table.roomId, table.id)
			.where(sql`state = 'pending'`),
		index('homeserver_outbox_finished').on(table.finishedAt)
	]
);
