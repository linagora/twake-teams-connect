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

// Whether a notification that met this bounded failure may still wait for a later attempt, within
// its retry bounds.
export type MayWait = (cause: TemporaryFailure) => boolean;

// A failure that may pass on a later attempt: the TeamsAdapter call that failed, or null when the
// homeserver or the bridge failed. A media upload the homeserver answered with a server error
// carries its status: it counts toward the retry bounds as a call to Teams does, so that a media
// store that keeps failing holds back no more than its message (#102).
export type TemporaryFailure =
	| { readonly reason: string; readonly call: FailedCall | null }
	| { readonly reason: string; readonly call: null; readonly uploadStatus: number };

// Whether the failure counts toward the retry bounds: a call to Teams, or an upload the homeserver
// answered with a server error. A homeserver that does not answer, or an error of the bridge's,
// has no bound: a homeserver's restart must not lose the messages that wait on it.
export function isBounded(cause: TemporaryFailure): boolean {
	return cause.call !== null || 'uploadStatus' in cause;
}

// The failure of a media upload the homeserver may take later: bounded when it answered with a
// server error, as a media store that fails does, and without a bound when it did not answer.
export function makeUploadFailure(status: number | null): TemporaryFailure {
	return status !== null && status >= 500
		? { reason: 'upload failed', call: null, uploadStatus: status }
		: { reason: 'upload failed', call: null };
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
