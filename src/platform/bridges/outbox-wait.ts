import { setTimeout as sleep } from 'node:timers/promises';

// The time a wait reads and sleeps by, which a test replaces.
export interface WaitClock {
	readonly now: () => number;
	readonly sleep: (ms: number) => Promise<void>;
}

const REAL_CLOCK: WaitClock = { now: () => Date.now(), sleep: (ms) => sleep(ms) };

// The longest a wait lasts, however the count goes: a bridge with many rooms sends its calls for
// hours, and a database that counts what it likes, as the bridge's role may make it, must not keep
// a deletion waiting for ever.
export const MOST_WAIT_MS = 6 * 3_600_000;

export interface ProgressWait {
	// How long the count may stay without a new lowest before the wait gives up.
	readonly stallMs: number;
	// How often the wait reads the count.
	readonly pollMs: number;
	// How long the wait lasts at most, MOST_WAIT_MS where it is left out.
	readonly mostMs?: number;
}

// Waits until no call is left, as long as the count of those left goes on getting lower than it ever
// was: a bridge with many rooms sends its calls to the homeserver for longer than any time fixed in
// advance. Gives up, with false, once the count stayed at its lowest for the stall time, as when the
// homeserver answers none: calls queued meanwhile are no progress (#318). It gives up too once it
// waited its most, whatever the count says.
export async function waitUntilNoneLeft(
	countLeft: () => Promise<number>,
	wait: ProgressWait,
	clock: WaitClock = REAL_CLOCK
): Promise<boolean> {
	let lowest = Number.POSITIVE_INFINITY;
	const startedAt = clock.now();
	let lowestSince = startedAt;
	for (;;) {
		const left = await countLeft();
		if (left === 0) return true;
		if (clock.now() - startedAt >= (wait.mostMs ?? MOST_WAIT_MS)) return false;
		if (left < lowest) {
			lowest = left;
			lowestSince = clock.now();
		} else if (clock.now() - lowestSince >= wait.stallMs) {
			return false;
		}
		await clock.sleep(wait.pollMs);
	}
}
