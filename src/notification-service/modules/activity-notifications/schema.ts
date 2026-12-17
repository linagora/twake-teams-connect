import { sql } from 'drizzle-orm';
import { check, index, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';

import { notificationService } from '../../schema.js';

export const ACTIVITY_NOTIFICATION_OUTCOMES = ['sent', 'failed'] as const;

// Each activity notification to send, keyed by the Teams user and the event, stored in the commit
// that acknowledges the event's push (spec #188). It holds the room and the writer's display name,
// from the push, until it has an outcome, and drops them then; never anything of the push's
// content. One without an outcome is due.
export const activityNotifications = notificationService.table(
	'activity_notifications',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		teamsUserId: uuid('teams_user_id').notNull(),
		eventId: text('event_id').notNull(),
		// The pairing whose pusher the push came through, which the logs name.
		pairingId: uuid('pairing_id').notNull(),
		roomId: text('room_id'),
		senderName: text('sender_name'),
		pushedAt: timestamp('pushed_at', { withTimezone: true }).notNull().defaultNow(),
		outcome: text('outcome', { enum: ACTIVITY_NOTIFICATION_OUTCOMES })
	},
	(table) => [
		unique('activity_notifications_teams_user_event').on(table.teamsUserId, table.eventId),
		index('activity_notifications_due')
			.on(table.pushedAt)
			.where(sql`outcome is null`),
		check(
			'activity_notifications_details_until_outcome',
			sql`(outcome is null) = (room_id is not null and sender_name is not null)`
		)
	]
);
