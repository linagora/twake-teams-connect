import { setTimeout as sleep } from 'node:timers/promises';

import { withAdvisoryLockIfFree, type DatabaseHandle } from './db.js';
import { reportError } from './errors.js';
import type { Logger } from './logger.js';

export interface WorkerOptions {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	// One pass runs at a time across the bridge's processes, under this advisory lock.
	readonly lock: string;
	readonly pollIntervalMs: number;
	// How soon the next pass comes after one that the lock, held elsewhere, kept from running: the poll
	// interval by default, which is long for a worker that shares its lock and seldom runs.
	readonly heldLockRetryMs?: number;
	// A pass that runs longer is stuck, and live turns false.
	readonly stuckAfterMs: number;
	readonly failureMessage: string;
	// A pass ends early once isStopping turns true. One whose parts go side by side, and follow one
	// another for as long as there is something due, tells when its oldest part started: whether it is
	// stuck counts from then.
	readonly runPass: (
		isStopping: () => boolean,
		countFrom: (startedAt: number) => void
	) => Promise<void>;
}

// Neither start nor wake can fail: a pass that fails is reported, and the loop goes on.
export interface Worker {
	start(): void;
	// Runs a pass at once, or right after the pass in progress.
	wake(): void;
	isStuck(): boolean;
	// Lets the pass in progress finish, then stops.
	stop(): Promise<void>;
}

// An exponential backoff from one second: the delay before the next attempt, after the given
// number of failed ones.
export function computeBackoffMs(attempts: number, maxMs: number): number {
	return Math.min(maxMs, 1_000 * 2 ** attempts);
}

// A pass that works through a backlog stops halfway to being stuck, so that a long backlog, such
// as the one Graph sends after an outage, never turns live false: the next pass goes on with it.
export function makePassDeadline(stuckAfterMs: number, isStopping: () => boolean): () => boolean {
	const endsAt = Date.now() + stuckAfterMs / 2;
	return () => isStopping() || Date.now() >= endsAt;
}

// A handled or postponed entry is no longer due: each round takes the next ones, until none is due
// or the pass is over.
export async function handleDueEntries<Entry extends object>(
	fetchDue: () => Promise<readonly Entry[]>,
	handle: (entry: Entry) => Promise<void>,
	isOver: () => boolean
): Promise<void> {
	for (;;) {
		const entries = await fetchDue();
		if (entries.length === 0) return;
		for (const entry of entries) {
			if (isOver()) return;
			await handle(entry);
		}
	}
}

// A background loop of passes: one at each poll interval, and one at once when woken.
export function makeWorker(options: WorkerOptions): Worker {
	let loop: Promise<void> | null = null;
	let stopping = false;
	let wakeRequested = false;
	let wakeSignal = new AbortController();
	let passStartedAt: number | null = null;

	const pause = async (durationMs: number): Promise<void> => {
		wakeSignal = new AbortController();
		try {
			await sleep(durationMs, null, { signal: wakeSignal.signal });
		} catch {
			wakeRequested = true;
		}
	};
	// Whether the lock let the pass run, even one that failed.
	const runPass = async (): Promise<boolean> => {
		passStartedAt = Date.now();
		try {
			return await withAdvisoryLockIfFree(options.database.sql, options.lock, () =>
				options.runPass(
					() => stopping,
					(startedAt) => {
						passStartedAt = startedAt;
					}
				)
			);
		} catch (error: unknown) {
			reportError(options.logger, error, {}, options.failureMessage);
			return true;
		} finally {
			passStartedAt = null;
		}
	};
	const run = async (): Promise<void> => {
		while (!stopping) {
			wakeRequested = false;
			const { pollIntervalMs, heldLockRetryMs = pollIntervalMs } = options;
			const hasRun = await runPass();
			if (!wakeRequested && !stopping) await pause(hasRun ? pollIntervalMs : heldLockRetryMs);
		}
	};

	return {
		start: () => {
			loop = run();
		},
		wake: () => {
			wakeRequested = true;
			wakeSignal.abort();
		},
		isStuck: () => passStartedAt !== null && Date.now() - passStartedAt > options.stuckAfterMs,
		stop: async () => {
			stopping = true;
			wakeSignal.abort();
			await loop;
		}
	};
}
