import { lte } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import { fileUrls } from './schema.js';

export const PURGE_LOCK = 'twake-teams-connect:file-url-purge';
// A pass deletes every expired record at once: a minute between two keeps the store close to the
// URLs that serve without a query a second, and a lifetime shorter than that, set for tests, is
// purged within itself.
const MAX_PURGE_INTERVAL_MS = 60_000;

export interface FileUrlPurgeDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly lifetimeMs: number;
	readonly stuckAfterMs: number;
}

// Deletes the records of the file URLs that expired: an expired URL answers as an unknown one, so
// its record serves no one, and the store need not keep which media a room's events gave.
export function makeFileUrlPurge(deps: FileUrlPurgeDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(MAX_PURGE_INTERVAL_MS, deps.lifetimeMs),
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'file URL purge failed',
		runPass: async () => {
			const purged = await deps.database.db
				.delete(fileUrls)
				.where(lte(fileUrls.expiresAt, new Date()))
				.returning({ id: fileUrls.id });
			if (purged.length > 0) deps.logger.info({ count: purged.length }, 'expired file URLs purged');
		}
	});
}
