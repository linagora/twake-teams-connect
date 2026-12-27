import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import { eraseSpentPeople } from './store.js';

const ERASURE_LOCK = 'twake-teams-connect:platform-expected-people-erasure';
// The people chosen with a URL are for the tenant that connects through it: once none can, the platform
// keeps them an hour at the most, or two where a pass fails.
export const EXPECTED_PEOPLE_ERASURE_INTERVAL_MS = 60 * 60 * 1_000;
// A pass is one statement on a table of a few rows a tenant: one that runs longer than this is stuck,
// which a report says. It turns no probe false.
const STUCK_AFTER_MS = 600_000;
// How long after its use a URL may still have its people. The tenant takes them in the save that joins it
// to the bridge, which may wait for the bridge's other work, never this long: past it, the platform
// stopped between the two.
const USE_LIMIT_MS = 60 * 60 * 1_000;

export interface ExpectedPeopleErasureDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
}

// Erases the people of the connection URLs that no tenant can connect through any more, at the platform's
// start and then every hour. A URL that connects its tenant or is revoked loses them at once: what is left
// for a pass is one that expired, and one whose use a stop of the platform cut short. Only one instance's
// pass runs at a time, under an advisory lock.
export function makeExpectedPeopleErasure(deps: ExpectedPeopleErasureDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: ERASURE_LOCK,
		pollIntervalMs: EXPECTED_PEOPLE_ERASURE_INTERVAL_MS,
		stuckAfterMs: STUCK_AFTER_MS,
		failureMessage: 'connection people erasure failed',
		runPass: async () => {
			const erased = await eraseSpentPeople(deps.database, new Date(Date.now() - USE_LIMIT_MS));
			if (erased > 0) deps.logger.info({ connections: erased }, 'connection people erased');
		}
	});
}
