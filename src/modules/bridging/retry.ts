import type { RetrySettings } from '../../config.js';
import type { Metrics } from '../../infra/metrics.js';
import { computeBackoffMs } from '../../infra/worker.js';
import type { AdapterFailure, TeamsAdapter } from '../../product/port.js';

// The longest backoff between two attempts, when Teams named no wait.
const MAX_BACKOFF_MS = 60_000;

// A TeamsAdapter call that failed, with the wait Teams asked for, if it named one.
export interface FailedCall {
	readonly operation: keyof TeamsAdapter;
	readonly failure: AdapterFailure;
	readonly retryAfterMs: number | null;
}

// Whether a notification that met this temporary failure at Teams may still wait for a later
// attempt, within its retry bounds.
export type MayWait = (call: FailedCall) => boolean;

// A failure that may pass on a later attempt: the TeamsAdapter call that failed, or null when the
// homeserver or the bridge failed.
export interface TemporaryFailure {
	readonly reason: string;
	readonly call: FailedCall | null;
}

// The attempts made, this one included, and the wait before the next, or null past the bounds.
export interface NextAttempt {
	readonly attempts: number;
	readonly delayMs: number | null;
}

export function makeFailedCall(
	operation: keyof TeamsAdapter,
	failed: { readonly failure: AdapterFailure; readonly retryAfterMs?: number }
): FailedCall {
	return { operation, failure: failed.failure, retryAfterMs: failed.retryAfterMs ?? null };
}

// Teams throttled the call, or it may pass later, having taken no effect (port.ts). A refusal
// would come again, and a send that may have taken effect, UNKNOWN, is never made again.
export function isTemporary(failure: AdapterFailure): boolean {
	return failure === 'RATE_LIMITED' || failure === 'TRANSIENT';
}

// The next attempt comes after the wait Teams asked for, or an exponential backoff, within the
// retry bounds: as many attempts as the settings allow, the last within their time of the start,
// when the message was queued or its first call failed. The bound on time compares the bridge's
// clock with a time the database stamped, which may differ by seconds on a bound of minutes.
export function computeNextAttempt(
	settings: RetrySettings,
	attemptsBefore: number,
	start: Date,
	cause: TemporaryFailure,
	maxBackoffMs: number = MAX_BACKOFF_MS
): NextAttempt {
	const attempts = attemptsBefore + 1;
	const delayMs = cause.call?.retryAfterMs ?? computeBackoffMs(attemptsBefore, maxBackoffMs);
	const isPastBounds =
		attempts >= settings.maxAttempts || Date.now() + delayMs > start.getTime() + settings.maxMs;
	return { attempts, delayMs: isPastBounds ? null : delayMs };
}

// The backoff before the next attempt of a failure that has no bound, the homeserver's.
export function computeUnboundedDelayMs(attemptsBefore: number): number {
	return computeBackoffMs(attemptsBefore, MAX_BACKOFF_MS);
}

// A call Teams throttled counts by operation, where Teams answered, whatever comes of it after; a
// counter cannot fail.
export function countRateLimited(metrics: Metrics, call: FailedCall): void {
	if (call.failure === 'RATE_LIMITED') metrics.teamsRateLimited.inc({ operation: call.operation });
}

// A call to Teams that goes again counts by operation; a counter cannot fail.
export function countRetry(metrics: Metrics, call: FailedCall | null): void {
	if (call !== null) metrics.teamsRetries.inc({ operation: call.operation });
}
