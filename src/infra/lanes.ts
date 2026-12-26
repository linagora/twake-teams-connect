import { setTimeout as sleep } from 'node:timers/promises';

import { makePassDeadline } from './worker.js';

// How long a key that becomes due while others are served may wait for its lane.
const ROUND_INTERVAL_MS = 500;

export interface LanesOptions {
	// The keys, such as home tenants, that have something due now. It gets those that have a lane:
	// none starts meanwhile, so what belongs to any other key is in no lane's hands.
	readonly fetchDueKeys: (keysInLane: readonly string[]) => Promise<readonly string[]>;
	// Handles what is due for the key, until nothing is or the lane is over.
	readonly runLane: (key: string, isLaneOver: () => boolean) => Promise<void>;
	readonly reportFailure: (key: string, error: unknown) => void;
	// A lane ends halfway to this, as a pass does, and its key gets another in the next round.
	readonly stuckAfterMs: number;
	readonly isStopping: () => boolean;
	// Tells when the oldest lane started, for the pass that runs them to count its time from.
	readonly countFrom: (startedAt: number) => void;
}

interface Lane {
	readonly startedAt: number;
	readonly ended: Promise<void>;
}

// Handles what is due in lanes, one for each key, which go side by side: one key's backlog or slow
// calls keep no other key waiting. It lasts for as long as a lane runs, however many follow one
// another, since an end that waited for them all would keep every key waiting for the slowest call.
// A lane that fails ends the others too, each once it handled its entry in progress, so that the
// next pass starts anew.
export async function runLanes(options: LanesOptions): Promise<void> {
	const lanes = new Map<string, Lane>();
	let hasFailed = false;
	const isEnding = (): boolean => hasFailed || options.isStopping();

	const runLane = async (key: string): Promise<void> => {
		try {
			await options.runLane(key, makePassDeadline(options.stuckAfterMs, isEnding));
		} catch (error: unknown) {
			hasFailed = true;
			options.reportFailure(key, error);
		} finally {
			lanes.delete(key);
		}
	};
	const waitForLanes = async (): Promise<void> => {
		await Promise.all([...lanes.values()].map(({ ended }) => ended));
	};

	try {
		while (!isEnding()) {
			const dueKeys = await options.fetchDueKeys([...lanes.keys()]);
			for (const key of dueKeys) {
				if (!lanes.has(key)) lanes.set(key, { startedAt: Date.now(), ended: runLane(key) });
			}
			if (lanes.size === 0) return;
			options.countFrom(Math.min(...[...lanes.values()].map(({ startedAt }) => startedAt)));
			await Promise.race([waitForLanes(), sleep(ROUND_INTERVAL_MS)]);
		}
	} catch (error: unknown) {
		hasFailed = true;
		throw error;
	} finally {
		await waitForLanes();
	}
}
