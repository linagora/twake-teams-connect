import { performance } from 'node:perf_hooks';

import { callSpaced, makeSpacing } from '../../../infra/spacing.js';
import { computeBackoffMs } from '../../../infra/worker.js';
import type { AdapterResult } from '../../../product/port.js';

// The longest hold after 429s in a row that named no wait, as the longest backoff of an attempt.
const MAX_HOLD_MS = 60_000;
// Four activity notifications a second at most: Graph serves the app five a second in a tenant, and
// throttles one that keeps above about 83 percent of that over a longer window (Microsoft Graph
// service-specific throttling limits, updated 2026-11-19, read 2026-12-17).
const SPACING_MS = 250;
// The spacing's one key: the limit is the app's, whoever the Teams colleague.
const SPACING_KEY = 'sendActivityNotification';

// The pace Microsoft allows the Teams app's activity notifications, in this process's memory: four
// a second at most, and none while it asked the app to wait. Its limit on them is the app's, in a
// tenant and across tenants (Microsoft Graph service-specific throttling limits, updated
// 2026-11-19, read 2026-12-17), so that a 429 holds every send: for its Retry-After, or else for a
// backoff that doubles at each 429 in a row, as Microsoft asks of an app it throttles without
// naming a wait (Microsoft Graph throttling guidance, updated 2025-08-06, read 2026-12-17).
export interface ActivityNotificationPace {
	isHeld(): boolean;
	// Makes the call once the spacing after the last one is over, and holds every send if Microsoft
	// throttles it. A 429 comes back with the hold as its wait, so that its activity notification
	// waits as long.
	send(call: () => Promise<AdapterResult<null>>): Promise<AdapterResult<null>>;
}

export function makeActivityNotificationPace(): ActivityNotificationPace {
	const spacing = makeSpacing(SPACING_MS);
	let heldUntil = 0;
	let throttledInARow = 0;
	return {
		isHeld: () => performance.now() < heldUntil,
		send: async (call) => {
			const sent = await callSpaced(spacing, SPACING_KEY, call);
			if (sent.ok || sent.failure !== 'RATE_LIMITED') {
				throttledInARow = 0;
				return sent;
			}
			const holdMs = sent.retryAfterMs ?? computeBackoffMs(throttledInARow, MAX_HOLD_MS);
			throttledInARow += 1;
			heldUntil = Math.max(heldUntil, performance.now() + holdMs);
			return { ...sent, retryAfterMs: holdMs };
		}
	};
}
