import { and, isNotNull, lte, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../../infra/db.js';
import type { Logger } from '../../../infra/logger.js';
import { makeWorker, type Worker } from '../../../infra/worker.js';
import { activityNotifications } from './schema.js';

const PURGE_LOCK = 'twake-teams-connect:activity-notification-purge';
// A pass deletes every activity notification past its retention at once: a minute between two
// keeps the table within a minute of it, and a retention shorter than that, set for tests, is
// purged within itself.
const MAX_PURGE_INTERVAL_MS = 60_000;

export interface ActivityNotificationPurgeDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly retentionMs: number;
	readonly stuckAfterMs: number;
}

// Deletes the activity notifications that have an outcome once their retention after the push is
// over, well past the homeserver's pushing them again: their key no longer serves to store a push
// once (#195). One still due stays, whatever its age.
export function makeActivityNotificationPurge(deps: ActivityNotificationPurgeDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(MAX_PURGE_INTERVAL_MS, deps.retentionMs),
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'activity notification purge failed',
		runPass: async () => {
			// By the database's clock, which stamped each push.
			const purged = await deps.database.db
				.delete(activityNotifications)
				.where(
					and(
						isNotNull(activityNotifications.outcome),
						lte(
							activityNotifications.pushedAt,
							sql`now() - make_interval(secs => ${deps.retentionMs / 1_000})`
						)
					)
				)
				.returning({ id: activityNotifications.id });
			if (purged.length > 0) {
				deps.logger.info({ count: purged.length }, 'activity notifications purged');
			}
		}
	});
}
