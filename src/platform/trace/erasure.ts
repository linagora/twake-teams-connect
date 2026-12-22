import { sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import { trace } from '../schema.js';

const ERASURE_LOCK = 'twake-teams-connect:platform-trace-erasure';
// How long the trace keeps a record, in calendar months counted back from the moment a pass looks:
// a record is erased once its time is before that day and hour twelve months ago.
const TRACE_RETENTION_MONTHS = 12;
// A record is to be erased within a day of its twelve months. The worker waits a whole interval
// after a pass that fails and after one that finds the lock taken, so that a pass a day would leave
// a record two days in either case: a pass an hour leaves it one hour more.
export const TRACE_ERASURE_INTERVAL_MS = 60 * 60 * 1_000;
// A pass is one statement, which the database ends in a fraction of a second for the records of a
// day and in seconds for those of a year: one that runs longer than this is stuck, which a report
// says. It turns no probe false.
const STUCK_AFTER_MS = 600_000;

export interface TraceErasureDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
}

// Erases the records of the trace that are older than twelve months, at the platform's start and
// then every hour. Only one instance's pass runs at a time, under an advisory lock, and the others
// leave the records to it. It touches nothing else: the statements are worked out from the bridges'
// link periods, and no record of the trace is part of them.
export function makeTraceErasure(deps: TraceErasureDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: ERASURE_LOCK,
		pollIntervalMs: TRACE_ERASURE_INTERVAL_MS,
		stuckAfterMs: STUCK_AFTER_MS,
		failureMessage: 'trace erasure failed',
		runPass: async () => {
			const erased = await eraseOldTraceRecords(deps.database);
			if (erased > 0) deps.logger.info({ erased }, 'trace records erased');
		}
	});
}

// Erases what the trace holds from before twelve months ago, which the database counts in UTC from
// its own clock, the one that gave each record its time, and tells how many records that was. A
// single statement, so that a pass that fails erases none.
export async function eraseOldTraceRecords(database: DatabaseHandle): Promise<number> {
	const rows = await database.db.execute<{ erased: number }>(sql`
		with erased as (
			delete from ${trace}
			where ${trace.at} < (now() at time zone 'UTC' - make_interval(months => ${TRACE_RETENTION_MONTHS})) at time zone 'UTC'
			returning 1
		)
		select count(*)::int as erased from erased
	`);
	return rows[0]?.erased ?? 0;
}
