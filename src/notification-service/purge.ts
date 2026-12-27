import type { DatabaseHandle } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import { makeWorker, type Worker } from '../infra/worker.js';
import { purgeActivityNotifications } from './modules/activity-notifications/purge.js';
import { purgeSignInCodes } from './modules/homeserver-lookup/codes.js';

const PURGE_LOCK = 'twake-teams-connect:notification-service-purge';
// A pass deletes at once all that is past its time: a minute between two keeps each table within a
// minute of it, and a retention shorter than that, set for tests, is purged within itself.
const MAX_PURGE_INTERVAL_MS = 60_000;

export interface PurgeDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly activityNotificationRetentionMs: number;
	readonly stuckAfterMs: number;
}

// Deletes what the service keeps for a time only, once that time is over.
export function makePurge(deps: PurgeDeps): Worker {
	const { database, logger, activityNotificationRetentionMs, stuckAfterMs } = deps;
	return makeWorker({
		database,
		logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(MAX_PURGE_INTERVAL_MS, activityNotificationRetentionMs),
		stuckAfterMs,
		failureMessage: 'purge failed',
		runPass: async () => {
			await purgeActivityNotifications(database, logger, activityNotificationRetentionMs);
			await purgeSignInCodes(database);
		}
	});
}
