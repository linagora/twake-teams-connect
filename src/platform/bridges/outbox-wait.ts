import { setTimeout as sleep } from 'node:timers/promises';

// The time a wait reads and sleeps by, which a test replaces.
export interface WaitClock {
	readonly now: () => number;
	readonly sleep: (ms: number) => Promise<void>;
}

const REAL_CLOCK: WaitClock = { now: () => Date.now(), sleep: (ms) => sleep(ms) };

export interface ProgressWait {
	// How long the count may stay without a new lowest before the wait gives up.
	readonly stallMs: number;
	// How often the wait reads the count.
	readonly pollMs: number;
}

// Waits until no call is left, as long as the count of those left goes on getting lower than it ever
// was: a bridge with many rooms sends its calls to the homeserver for longer than any time fixed in
// advance. Gives up, with false, once the count stayed at its lowest for the stall time, as when the
// homeserver answers none: calls queued meanwhile are no progress (#318).
export async function waitUntilNoneLeft(
	countLeft: () => Promise<number>,
	wait: ProgressWait,
	clock: WaitClock = REAL_CLOCK
): Promise<boolean> {
	let lowest = Number.POSITIVE_INFINITY;
	let lowestSince = clock.now();
	for (;;) {
		const left = await countLeft();
		if (left === 0) return true;
		if (left < lowest) {
			lowest = left;
			lowestSince = clock.now();
		} else if (clock.now() - lowestSince >= wait.stallMs) {
			return false;
		}
		await clock.sleep(wait.pollMs);
	}
}
