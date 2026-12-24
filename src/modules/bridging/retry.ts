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
	| { readonly reason: string; readonly call: null; readonly uploadStatus: number }
	// A reaction the bridge set a moment ago, which a read of its message may not list yet, names the
	// wait before the next attempt (#428), as a call to Teams names its own, retryAfterMs.
	| { readonly reason: string; readonly call: null; readonly waitMs: number };

// The wait the cause itself names before the next attempt, Teams' or its own; null for none.
function findNamedWaitMs(cause: TemporaryFailure): number | null {
	return 'waitMs' in cause ? cause.waitMs : (cause.call?.retryAfterMs ?? null);
}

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
	const delayMs = findNamedWaitMs(cause) ?? computeBackoffMs(attemptsBefore, maxBackoffMs);
	const isPastBounds =
		attempts >= settings.maxAttempts || Date.now() + delayMs > start.getTime() + settings.maxMs;
	return { attempts, delayMs: isPastBounds ? null : delayMs };
}

// The backoff before the next attempt of a failure that has no bound, the homeserver's, or the wait
// the cause names, as a reaction that Teams may not list yet does.
export function computeUnboundedDelayMs(attemptsBefore: number, cause: TemporaryFailure): number {
	return findNamedWaitMs(cause) ?? computeBackoffMs(attemptsBefore, MAX_BACKOFF_MS);
}

// A link's work at Teams that goes on as long as the link lasts, as its subscription and its
// catch-up do: the attempts since its last success, and when a call that may pass later first
// failed among them.
export interface LinkAttempts {
	readonly attempts: number;
	readonly teamsFailedAt: Date | null;
}

// The next attempt of such work, with the attempts it counts and the start of its retry bounds.
export interface LinkNextAttempt {
	readonly attempts: number;
	readonly delayMs: number;
	readonly teamsFailedAt: Date | null;
	// Whether the call goes again within the retry bounds, which counts it among the retries.
	readonly isRetried: boolean;
}

// A call Teams throttled, or that may pass later, goes again after the wait Teams asked for, or a
// backoff, within the retry bounds counted from its first failure since the last success. Past
// them, after a refusal, or after an error of the bridge's, the work waits for a backoff that
// grows from one second with its failures since the last success, or for Teams' wait when longer,
// up to maxDelayMs. A failure that may pass later opens the bounds' window, which only a success
// closes: a refusal or an error of the bridge's leaves it as it is, as the inbox does.
export function computeLinkNextAttempt(
	settings: RetrySettings,
	state: LinkAttempts,
	cause: TemporaryFailure,
	maxDelayMs: number
): LinkNextAttempt {
	const { call } = cause;
	const mayPass = call !== null && isTemporary(call.failure);
	const start = state.teamsFailedAt ?? new Date();
	const retryDelayMs = mayPass
		? computeNextAttempt(settings, state.attempts, start, cause).delayMs
		: null;
	const backoffMs = Math.max(computeBackoffMs(state.attempts, maxDelayMs), call?.retryAfterMs ?? 0);
	return {
		attempts: state.attempts + 1,
		delayMs: retryDelayMs ?? Math.min(maxDelayMs, backoffMs),
		teamsFailedAt: mayPass ? start : state.teamsFailedAt,
		isRetried: retryDelayMs !== null
	};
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
