import { setTimeout as sleep } from 'node:timers/promises';

import type { CallFailure, CallResult } from '../../product/graph/protocol.js';

export interface RetryPlan {
	readonly intervalMs: number;
	readonly limitMs: number;
}

// How long a call waits for a directory object that its session has just made, and how often it
// asks again. Graph refused with 400 `Request_BadRequest` the assignment of a guest account invited
// less than a second before, and accepted it 6 to 7 s after the invitation (runs of 2026-12-22 to
// 24, docs/research/2026-12-23-tenant-setup-run.md, section 8.2), and Microsoft's directory is
// eventually consistent. No page and no run gives this delay for a grant: its use for the grant
// that follows the creation of the LINAGORA app's enterprise application is an inference from the
// assignment's.
export const NEW_OBJECT_RETRY: RetryPlan = { intervalMs: 2_000, limitMs: 20_000 };

// An answer that says the object is not there yet: Graph's 400 or 404. Any other answer, a 403 as
// well, is final.
function isNotSeenYet(failure: CallFailure): boolean {
	return failure.kind === 'answered' && (failure.status === 400 || failure.status === 404);
}

// Makes the call, and makes it again at each interval while Graph does not see the object yet, for
// the plan's limit at most: the last answer is the call's.
export async function retryWhileNotSeen<Result extends CallResult<unknown>>(
	plan: RetryPlan,
	attempt: () => Promise<Result>
): Promise<Result> {
	const startedAt = Date.now();
	for (;;) {
		const result = await attempt();
		const isLate = Date.now() - startedAt + plan.intervalMs > plan.limitMs;
		if (result.ok || !isNotSeenYet(result.failure) || isLate) return result;
		await sleep(plan.intervalMs);
	}
}
