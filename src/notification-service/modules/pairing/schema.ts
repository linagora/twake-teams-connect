import { text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { notificationService } from '../../schema.js';

// Each pairing of a Teams colleague's Twake Chat account with their Teams account, for one session
// of the Twake Chat tab: the Matrix user, the Teams user by their object id, and a hash of the
// pushkey of the session's pusher, the pairing's only proof in a push. A Teams colleague holds one
// pairing per session.
export const pairings = notificationService.table('pairings', {
	id: uuid('id').primaryKey().defaultRandom(),
	matrixUserId: text('matrix_user_id').notNull(),
	teamsUserId: uuid('teams_user_id').notNull(),
	pushkeyHash: text('pushkey_hash').notNull().unique(),
	pairedAt: timestamp('paired_at', { withTimezone: true }).notNull().defaultNow()
});
