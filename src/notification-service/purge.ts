import { makeWorker, type Worker } from '../infra/worker.js';
import { purgeActivityNotifications } from './modules/activity-notifications/purge.js';
import { purgeSignInCodes } from './modules/homeserver-lookup/codes.js';
import { endUnusedPairings, type PairingEndDeps } from './modules/pairing/end.js';

const PURGE_LOCK = 'twake-teams-connect:notification-service-purge';
// A pass deletes at once all that is past its time: a minute between two keeps each table within a
// minute of it, and a shorter time, set for tests, is purged within itself.
const MAX_PURGE_INTERVAL_MS = 60_000;

export interface PurgeDeps extends PairingEndDeps {
	readonly activityNotificationRetentionMs: number;
	readonly pairingMaxIdleMs: number;
	readonly stuckAfterMs: number;
}

// Deletes what the service keeps for a time only, once that time is over.
export function makePurge(deps: PurgeDeps): Worker {
	const { database, logger, activityNotificationRetentionMs, pairingMaxIdleMs, stuckAfterMs } =
		deps;
	return makeWorker({
		database,
		logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(
			MAX_PURGE_INTERVAL_MS,
			activityNotificationRetentionMs,
			pairingMaxIdleMs
		),
		stuckAfterMs,
		failureMessage: 'purge failed',
		runPass: async () => {
			await purgeActivityNotifications(database, logger, activityNotificationRetentionMs);
			await purgeSignInCodes(database);
			await endUnusedPairings(deps, pairingMaxIdleMs);
		}
	});
}
