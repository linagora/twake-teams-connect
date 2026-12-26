import { performance } from 'node:perf_hooks';

import { and, eq, gt, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm';
import type { Counter } from 'prom-client';

import type { DatabaseHandle } from '../../../infra/db.js';
import { withLogContext, type Logger } from '../../../infra/logger.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../../../infra/worker.js';
import { makeMatrixCorrelationId } from '../../../modules/bridging/correlation.js';
import { isTemporary } from '../../../modules/bridging/retry.js';
import type { AdapterFailure, AdapterResult } from '../../../product/port.js';
import type { TeamsAppTab } from '../../config.js';
import type { TeamsAppAdapter, TeamsAppOperation } from '../../product/port.js';
import { pairings } from '../pairing/schema.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { makeActivityNotificationPace, type ActivityNotificationPace } from './pace.js';
import { makeActivityNotificationRequest } from './request.js';
import {
	activityNotifications,
	type ActivityNotificationKind,
	type ActivityNotificationOutcome
} from './schema.js';

const ACTIVITY_NOTIFICATION_LOCK = 'twake-teams-connect:activity-notification-worker';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// The longest backoff between two attempts, when Microsoft named no wait, as the bridge's.
const MAX_BACKOFF_MS = 60_000;
// The operation of the port the metrics name these calls after.
const SEND_OPERATION = 'sendActivityNotification' satisfies TeamsAppOperation;

export interface ActivityNotificationWorkerDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly registry: TenantRegistry;
	readonly tab: TeamsAppTab;
	readonly outcomes: Counter<'outcome'>;
	readonly retries: Counter<'operation'>;
	readonly rateLimited: Counter<'operation'>;
	readonly logger: Logger;
	readonly stuckAfterMs: number;
	// How long after its push an activity notification may still go.
	readonly maxAgeMs: number;
}

interface DueActivityNotification {
	readonly id: string;
	readonly tenantId: string;
	readonly teamsUserId: string;
	readonly eventId: string;
	readonly pairingId: string;
	readonly kind: ActivityNotificationKind;
	readonly roomId: string | null;
	readonly senderName: string | null;
	readonly attempts: number;
	// When its bound after the push passes, by the process's monotonic clock.
	readonly lateAt: number;
}

// The ids a line about an activity notification names.
interface ActivityNotificationIds {
	readonly eventId: string;
	readonly roomId: string;
	readonly pairingId: string;
}

// Sends each due activity notification, oldest push first, then keeps its outcome and drops its
// room and the display name of who wrote or invited. Each pass first drops those still unsent past
// their bound after the push, then sends nothing while Microsoft asked the app to wait.
export function makeActivityNotificationWorker(deps: ActivityNotificationWorkerDeps): Worker {
	const pace = makeActivityNotificationPace();
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: ACTIVITY_NOTIFICATION_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'activity notification pass failed',
		runPass: async (isStopping) => {
			await dropLateActivityNotifications(deps);
			if (pace.isHeld()) return;
			const isPassOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			await handleDueEntries(
				() => fetchDueActivityNotifications(deps),
				(due) => sendActivityNotification(deps, pace, due),
				() => isPassOver() || pace.isHeld()
			);
		}
	});
}

// The time of a push past which its activity notification would come too late, by the database's
// clock, which stamped the push.
function makeLatePushBound(deps: ActivityNotificationWorkerDeps): SQL {
	return sql`now() - make_interval(secs => ${deps.maxAgeMs / 1_000})`;
}

// A late activity notification misleads (spec #188): one still unsent past its bound after the
// push is dropped, and counted.
async function dropLateActivityNotifications(deps: ActivityNotificationWorkerDeps): Promise<void> {
	const dropped = await deps.database.db
		.update(activityNotifications)
		.set({ outcome: 'dropped', roomId: null, senderName: null })
		.where(
			and(
				isNull(activityNotifications.outcome),
				lte(activityNotifications.pushedAt, makeLatePushBound(deps))
			)
		)
		.returning({
			eventId: activityNotifications.eventId,
			pairingId: activityNotifications.pairingId
		});
	dropped.forEach((ids) => {
		deps.outcomes.inc({ outcome: 'dropped' });
		deps.logger.warn(ids, 'activity notification dropped');
	});
}

// The database tells how long each has left before its bound, which the process then counts down
// by its own clock, read before the database reads its, so that the count never ends late. One whose
// home tenant nothing names has no app token to go with: it waits for its bound, which drops it.
async function fetchDueActivityNotifications(
	deps: ActivityNotificationWorkerDeps
): Promise<DueActivityNotification[]> {
	const bound = makeLatePushBound(deps);
	const tenantId = deps.registry.computeTenantId(activityNotifications.tenantId);
	const readAt = performance.now();
	const rows = await deps.database.db
		.select({
			id: activityNotifications.id,
			tenantId,
			teamsUserId: activityNotifications.teamsUserId,
			eventId: activityNotifications.eventId,
			pairingId: activityNotifications.pairingId,
			kind: activityNotifications.kind,
			roomId: activityNotifications.roomId,
			senderName: activityNotifications.senderName,
			attempts: activityNotifications.attempts,
			msLeft:
				sql<number>`extract(epoch from ${activityNotifications.pushedAt} - (${bound})) * 1000`.mapWith(
					Number
				)
		})
		.from(activityNotifications)
		.where(
			and(
				isNull(activityNotifications.outcome),
				isNotNull(tenantId),
				gt(activityNotifications.pushedAt, bound),
				or(
					isNull(activityNotifications.nextAttemptAt),
					lte(activityNotifications.nextAttemptAt, new Date())
				)
			)
		)
		.orderBy(activityNotifications.pushedAt)
		.limit(BATCH_SIZE);
	return rows.flatMap(({ msLeft, tenantId: heldTenantId, ...due }) =>
		heldTenantId === null ? [] : [{ ...due, tenantId: heldTenantId, lateAt: readAt + msLeft }]
	);
}

// What comes of an activity notification once Microsoft answered: its outcome, with the failure
// Microsoft's answer reads as, if any; or, after a failure that may pass, its next attempt.
type Settlement =
	| {
			readonly kind: 'ended';
			readonly outcome: ActivityNotificationOutcome;
			readonly failure: AdapterFailure | null;
	  }
	| { readonly kind: 'retried'; readonly failure: AdapterFailure; readonly delayMs: number };

type Ended = Extract<Settlement, { readonly kind: 'ended' }>;
type Retried = Extract<Settlement, { readonly kind: 'retried' }>;

// Every line logged meanwhile, the adapter's included, carries the event's correlation id, as the
// bridge's lines for a Matrix event do.
async function sendActivityNotification(
	deps: ActivityNotificationWorkerDeps,
	pace: ActivityNotificationPace,
	due: DueActivityNotification
): Promise<void> {
	const { tenantId, teamsUserId, eventId, pairingId, kind, roomId, senderName } = due;
	// The table's check keeps both until the outcome.
	if (roomId === null || senderName === null) {
		throw new Error('A due activity notification has no room or no sender');
	}
	// Its bound passed while the pass waited on Microsoft for the ones before it: the next pass
	// drops it rather than send it late (spec #188).
	if (performance.now() >= due.lateAt) return;
	const isAppNotInstalled = await withLogContext(
		{ correlationId: makeMatrixCorrelationId(eventId) },
		async () => {
			const request = makeActivityNotificationRequest(deps.tab, {
				teamsUserId,
				eventId,
				kind,
				roomId,
				senderName
			});
			const sent = await pace.send(() =>
				deps.adapter.sendActivityNotification({ tenantId, teamsUserId }, request)
			);
			if (!sent.ok && sent.failure === 'RATE_LIMITED') {
				deps.rateLimited.inc({ operation: SEND_OPERATION });
			}
			const settlement = computeSettlement(sent, due.attempts);
			const ids = { eventId, roomId, pairingId };
			if (settlement.kind === 'retried') {
				await saveNextAttempt(deps, due, settlement, ids);
				return false;
			}
			const isKept = await saveOutcome(deps, due, settlement, ids);
			return isKept && settlement.outcome === 'app_not_installed';
		}
	);
	// Outside the event's log context, so that the line names the pairing and its home tenant alone:
	// by them the bridge admin finds whom the tenant admin should install the Teams app for (spec
	// #188).
	if (isAppNotInstalled) deps.logger.warn({ pairingId, tenantId }, 'teams app not installed');
}

// Microsoft lacks the operation for a Teams colleague for whom the Teams app is not installed, or
// whose home tenant the app has no presence in, which is counted apart, since only the tenant admin
// mends it (spec #188). Microsoft throttling the app, a failure of Microsoft's, or an answer that
// did not come, may pass later, as for the bridge: the next attempt comes after Microsoft's wait, or
// the pace's hold, or a backoff, until the activity notification is dropped (spec #188). Sent again,
// it takes the place of one Microsoft took before its answer was lost (#195).
function computeSettlement(sent: AdapterResult<null>, attemptsBefore: number): Settlement {
	if (sent.ok) return { kind: 'ended', outcome: 'sent', failure: null };
	if (isTemporary(sent.failure)) {
		const delayMs = sent.retryAfterMs ?? computeBackoffMs(attemptsBefore, MAX_BACKOFF_MS);
		return { kind: 'retried', failure: sent.failure, delayMs };
	}
	const outcome = sent.failure === 'UNSUPPORTED' ? 'app_not_installed' : 'failed';
	return { kind: 'ended', outcome, failure: sent.failure };
}

// Whether it kept the outcome: an activity notification that has one already, which another pass
// gave it, keeps the first, counted once.
async function saveOutcome(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification,
	settlement: Ended,
	ids: ActivityNotificationIds
): Promise<boolean> {
	const endedPairings = await deps.database.db.transaction(async (tx) => {
		const kept = await tx
			.update(activityNotifications)
			.set({ outcome: settlement.outcome, roomId: null, senderName: null })
			.where(and(eq(activityNotifications.id, due.id), isNull(activityNotifications.outcome)))
			.returning({ id: activityNotifications.id });
		if (kept.length === 0) return null;
		// A 404 reads as a Teams colleague Microsoft no longer knows, who gets nothing more: the
		// homeserver drops the pushers of their pairings once the push gateway rejects their
		// pushkeys (spec #188). Graph answered 403 to an object id no tenant holds, which keeps the
		// pairing (docs/decisions.md, 2026-12-18).
		if (settlement.failure !== 'NOT_FOUND') return [];
		return tx
			.delete(pairings)
			.where(
				and(
					eq(deps.registry.computeTenantId(pairings.tenantId), due.tenantId),
					eq(pairings.teamsUserId, due.teamsUserId)
				)
			)
			.returning({ id: pairings.id });
	});
	if (endedPairings === null) return false;
	deps.outcomes.inc({ outcome: settlement.outcome });
	if (settlement.outcome === 'sent') deps.logger.info(ids, 'activity notification sent');
	if (settlement.outcome === 'failed') {
		deps.logger.warn({ ...ids, failure: settlement.failure }, 'activity notification failed');
	}
	endedPairings.forEach(({ id }) => {
		deps.logger.warn({ pairingId: id, tenantId: due.tenantId }, 'pairing ended');
	});
	return true;
}

// The next attempt's time is the service's, which the due ones are read by. One that has an
// outcome already keeps it.
async function saveNextAttempt(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification,
	settlement: Retried,
	ids: ActivityNotificationIds
): Promise<void> {
	const attempts = due.attempts + 1;
	const { failure, delayMs } = settlement;
	const kept = await deps.database.db
		.update(activityNotifications)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(and(eq(activityNotifications.id, due.id), isNull(activityNotifications.outcome)))
		.returning({ id: activityNotifications.id });
	if (kept.length === 0) return;
	deps.retries.inc({ operation: SEND_OPERATION });
	deps.logger.warn({ ...ids, failure, attempts, delayMs }, 'activity notification retried');
}
