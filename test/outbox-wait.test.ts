import { describe, expect, it } from 'vitest';

import {
	MOST_WAIT_MS,
	waitUntilNoneLeft,
	type WaitClock
} from '../src/platform/bridges/outbox-wait.js';

const WAIT = { stallMs: 250, pollMs: 100 };

// A clock that moves only as the wait sleeps, and the counts the wait reads, one per look, the last
// one for every look after.
function makeScene(counts: readonly number[]): {
	readonly clock: WaitClock;
	readonly countLeft: () => Promise<number>;
	readonly looks: () => number;
	readonly elapsedMs: () => number;
} {
	let time = 0;
	let looked = 0;
	return {
		clock: {
			now: () => time,
			sleep: (ms) => {
				time += ms;
				return Promise.resolve();
			}
		},
		countLeft: () => {
			const count = counts[Math.min(looked, counts.length - 1)] ?? 0;
			looked += 1;
			return Promise.resolve(count);
		},
		looks: () => looked,
		elapsedMs: () => time
	};
}

// What a deletion waits for before it stops the bridge: its calls to the homeserver, which a bridge
// with many rooms sends for longer than any fixed time, as long as it sends them (#318).
describe('the wait for the bridge calls to the homeserver', () => {
	it('ends at once when none is left', async () => {
		const scene = makeScene([0]);

		expect(await waitUntilNoneLeft(scene.countLeft, WAIT, scene.clock)).toBe(true);
		expect(scene.elapsedMs()).toBe(0);
	});

	it('goes on past the time without progress for as long as the count goes down, and ends when none is left', async () => {
		const scene = makeScene([6, 5, 4, 3, 2, 1, 0]);

		expect(await waitUntilNoneLeft(scene.countLeft, WAIT, scene.clock)).toBe(true);
		expect(scene.elapsedMs()).toBeGreaterThan(WAIT.stallMs);
	});

	it('gives up once the count has not gone below its lowest for the time without progress', async () => {
		const scene = makeScene([5, 4, 4, 4, 4, 4, 4, 4]);

		expect(await waitUntilNoneLeft(scene.countLeft, WAIT, scene.clock)).toBe(false);
		// The lowest count was read at 100 ms, and the wait stopped once 250 ms went by without a lower.
		expect(scene.elapsedMs()).toBe(400);
	});

	it('takes calls queued meanwhile for no progress, while the count does not fall below its lowest', async () => {
		const scene = makeScene([5, 6, 5, 6, 5, 6, 5, 6]);

		expect(await waitUntilNoneLeft(scene.countLeft, WAIT, scene.clock)).toBe(false);
	});

	it('counts the time without progress from the last lowest count, not from the start', async () => {
		const scene = makeScene([9, 9, 9, 8, 8, 8, 7, 7, 7, 0]);

		expect(await waitUntilNoneLeft(scene.countLeft, WAIT, scene.clock)).toBe(true);
	});

	// A database that gives a lower count at each look, as one whose own views make the counts do.
	describe('whatever counts the bridge’s database gives', () => {
		const makeAlwaysLower = (): (() => Promise<number>) => {
			let looked = 0;
			return () => Promise.resolve(1_000_000_000 - (looked += 1));
		};

		it('gives up once it waited the most that it waits', async () => {
			const scene = makeScene([0]);

			expect(
				await waitUntilNoneLeft(makeAlwaysLower(), { ...WAIT, mostMs: 1_000 }, scene.clock)
			).toBe(false);
			expect(scene.elapsedMs()).toBe(1_000);
		});

		it('waits for hours by default, for a bridge with many rooms', async () => {
			const scene = makeScene([0]);

			expect(await waitUntilNoneLeft(makeAlwaysLower(), WAIT, scene.clock)).toBe(false);
			expect(scene.elapsedMs()).toBe(MOST_WAIT_MS);
			expect(MOST_WAIT_MS).toBeGreaterThanOrEqual(3_600_000);
		});
	});
});
