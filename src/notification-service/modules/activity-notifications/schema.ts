import { sql } from 'drizzle-orm';
import { check, index, integer, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { notificationService } from '../../schema.js';

// Sent; not sent, since the Teams app is not installed for the Teams user; superseded, by a later one
// that waited for its turn with it, for the same chat; dropped, still unsent past its bound after the
// push; or not sent, for any other reason.
export const ACTIVITY_NOTIFICATION_OUTCOMES = [
	'sent',
	'app_not_installed',
	'superseded',
	'dropped',
	'failed'
] as const;
export type ActivityNotificationOutcome = (typeof ACTIVITY_NOTIFICATION_OUTCOMES)[number];

// What an activity notification tells of: a new message, or an invitation of the Teams colleague.
export const ACTIVITY_NOTIFICATION_KINDS = ['message', 'invitation'] as const;
export type ActivityNotificationKind = (typeof ACTIVITY_NOTIFICATION_KINDS)[number];

// Each activity notification to send, keyed by the Teams user, a home tenant and an object id, and
// by the event, stored in the commit that acknowledges the event's push (spec #188). One stored
// before the service had a tenant registry names no home tenant, as its pairing. It holds what it
// tells of, and the room and the display name of who wrote or invited, from the push, until it has
// an outcome, and drops these two then; never anything of the push's content. One without an outcome
// is due, from its next attempt on once Microsoft failed one or its Teams user got as many as they
// may; one with an outcome is purged once its retention after the push is over.
export const activityNotifications = notificationService.table(
	'activity_notifications',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		tenantId: uuid('tenant_id'),
		teamsUserId: uuid('teams_user_id').notNull(),
		eventId: text('event_id').notNull(),
		// The pairing whose pusher the push came through, which the logs name.
		pairingId: uuid('pairing_id').notNull(),
		kind: text('kind', { enum: ACTIVITY_NOTIFICATION_KINDS }).notNull(),
		roomId: text('room_id'),
		senderName: text('sender_name'),
		pushedAt: timestamp('pushed_at', { withTimezone: true }).notNull().defaultNow(),
		// The attempts Microsoft failed, and when the next one may go, by the service's clock.
		attempts: integer('attempts').notNull().default(0),
		nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }),
		// When its Teams user last got it, or may have, Microsoft having failed or not having answered:
		// how many each one gets in a minute counts from it (#498).
		sentAt: timestamp('sent_at', { withTimezone: true }),
		outcome: text('outcome', { enum: ACTIVITY_NOTIFICATION_OUTCOMES })
	},
	(table) => [
		unique('activity_notifications_tenant_user_event').on(
			table.tenantId,
			table.teamsUserId,
			table.eventId
		),
		index('activity_notifications_due')
			.on(table.pushedAt)
			.where(sql`outcome is null`),
		index('activity_notifications_settled')
			.on(table.pushedAt)
			.where(sql`outcome is not null`),
		index('activity_notifications_sent')
			.on(table.teamsUserId, table.sentAt)
			.where(sql`sent_at is not null`),
		check(
			'activity_notifications_details_until_outcome',
			sql`(outcome is null) = (room_id is not null and sender_name is not null)`
		)
	]
);
