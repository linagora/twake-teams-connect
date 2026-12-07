import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

// When each key, such as a chat, last made a call, in this process's memory, for a limit that keeps
// a key's calls a spacing apart. The spacing runs from the end of the last call, so that two calls
// never reach the other side closer than that, whatever the time each took to reach it.
export interface Spacing {
	// How long the key must still wait, in milliseconds, before its next call.
	computeWaitMs(key: string, now: number): number;
	// Starts the key's spacing again. It only updates memory, which cannot fail.
	record(key: string, endedAt: number): void;
}

// The keys stay in the order of their last call, so those whose spacing is over come first and
// leave as soon as another call is recorded.
export function makeSpacing(spacingMs: number): Spacing {
	const lastCalls = new Map<string, number>();
	return {
		computeWaitMs: (key, now) => {
			const endedAt = lastCalls.get(key);
			return endedAt === undefined ? 0 : Math.max(0, endedAt + spacingMs - now);
		},
		record: (key, endedAt) => {
			lastCalls.delete(key);
			lastCalls.set(key, endedAt);
			for (const [oldKey, oldEndedAt] of lastCalls) {
				if (oldEndedAt + spacingMs > endedAt) break;
				lastCalls.delete(oldKey);
			}
		}
	};
}

// Makes the call once the key's spacing is over, and starts the spacing again when the call ends,
// whether it succeeded or not: the other side counted it either way.
export async function callSpaced<T>(
	spacing: Spacing,
	key: string,
	call: () => Promise<T>
): Promise<T> {
	await sleep(spacing.computeWaitMs(key, performance.now()));
	try {
		return await call();
	} finally {
		spacing.record(key, performance.now());
	}
}
