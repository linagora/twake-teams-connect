import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';

import { callSpaced, makeSpacing } from '../../../infra/spacing.js';
import { computeBackoffMs } from '../../../infra/worker.js';
import type { AdapterResult } from '../../../product/port.js';

// The longest hold after 429s in a row that named no wait, as the longest backoff of an attempt.
const MAX_HOLD_MS = 60_000;
// Graph serves the app five activity notifications a second in a tenant and fifty a second across
// tenants, and throttles one that keeps above about 83 percent of a limit over a longer window
// (Microsoft Graph service-specific throttling limits, updated 2026-11-19, read 2026-12-26): four a
// second at most in a tenant, and forty across tenants.
const TENANT_SPACING_MS = 250;
const APP_SPACING_MS = 25;

// The pace Microsoft allows the Teams app's activity notifications, in this process's memory. Each
// home tenant has its own, whoever the Teams colleague, under one for the app as a whole. A 429 holds
// the home tenant it came for, and no other: for its Retry-After, or else for a backoff that doubles
// at each 429 in a row there, as Microsoft asks of an app it throttles without naming a wait
// (Microsoft Graph throttling guidance, updated 2025-08-06, read 2026-12-17).
export interface ActivityNotificationPace {
	isHeld(tenantId: string): boolean;
	// Makes the call once the home tenant's pace, then the app's, let it go, and holds the home tenant
	// if Microsoft throttles it. A 429 comes back with the hold as its wait, so that its activity
	// notification waits as long. A home tenant makes one call at a time.
	send(tenantId: string, call: () => Promise<AdapterResult<null>>): Promise<AdapterResult<null>>;
}

interface Hold {
	readonly until: number;
	readonly throttledInARow: number;
}

export function makeActivityNotificationPace(): ActivityNotificationPace {
	const spacing = makeSpacing(TENANT_SPACING_MS);
	const takeTurn = makeTurnstile(APP_SPACING_MS);
	const holds = new Map<string, Hold>();
	return {
		isHeld: (tenantId) => performance.now() < (holds.get(tenantId)?.until ?? 0),
		send: async (tenantId, call) => {
			const sent = await callSpaced(spacing, tenantId, async () => {
				await takeTurn();
				return call();
			});
			if (sent.ok || sent.failure !== 'RATE_LIMITED') {
				holds.delete(tenantId);
				return sent;
			}
			const throttledInARow = holds.get(tenantId)?.throttledInARow ?? 0;
			const holdMs = sent.retryAfterMs ?? computeBackoffMs(throttledInARow, MAX_HOLD_MS);
			holds.set(tenantId, {
				until: performance.now() + holdMs,
				throttledInARow: throttledInARow + 1
			});
			return { ...sent, retryAfterMs: holdMs };
		}
	};
}

// Lets its callers through one by one, in the order they came, the spacing apart at least, for calls
// made side by side, where a spacing from the end of the last call would let several go at once.
function makeTurnstile(spacingMs: number): () => Promise<void> {
	let lastTurn: Promise<void> = Promise.resolve();
	const waitAfter = async (turn: Promise<void>): Promise<void> => {
		await turn;
		await sleep(spacingMs);
	};
	return () => {
		const turn = lastTurn;
		lastTurn = waitAfter(turn);
		return turn;
	};
}
