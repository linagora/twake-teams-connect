import {
	and,
	desc,
	eq,
	gt,
	isNull,
	lte,
	min,
	ne,
	notInArray,
	or,
	sql,
	type SQL
} from 'drizzle-orm';
import type { Counter } from 'prom-client';

import type { DatabaseHandle } from '../../../infra/db.js';
import { reportError } from '../../../infra/errors.js';
import { runLanes } from '../../../infra/lanes.js';
import { withLogContext, type Logger } from '../../../infra/logger.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makeWorker,
	type Worker
} from '../../../infra/worker.js';
import { makeMatrixCorrelationId } from '../../../modules/bridging/correlation.js';
import { isTemporary } from '../../../modules/bridging/retry.js';
import type { AdapterFailure, AdapterResult } from '../../../product/port.js';
import type { TeamsAppTab } from '../../config.js';
import type { TeamsAppAdapter, TeamsAppOperation } from '../../product/port.js';
import { countAndLogEnds, deletePairings } from '../pairing/end.js';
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
const POLL_INTERVAL_MS = 1_000;
const FAILURE_MESSAGE = 'activity notification pass failed';
// The longest backoff between two attempts, when Microsoft named no wait, as the bridge's.
const MAX_BACKOFF_MS = 60_000;
// The operation of the port the metrics name these calls after.
const SEND_OPERATION = 'sendActivityNotification' satisfies TeamsAppOperation;
// How many a Teams colleague gets in any sixty seconds: "Apps mustn't send more than 10 notifications
// per minute to a user" (Microsoft Teams Store validation guidelines, updated 2026-10-23, read
// 2026-12-26).
const MAX_SENT_IN_A_MINUTE = 10;

export interface ActivityNotificationWorkerDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly registry: TenantRegistry;
	readonly tab: TeamsAppTab;
	readonly outcomes: Counter<'outcome'>;
	readonly pairingEnds: Counter<'cause'>;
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
}

// The ids a line about an activity notification names.
interface ActivityNotificationIds {
	readonly eventId: string;
	readonly roomId: string;
	readonly pairingId: string;
}

// Sends each due activity notification, then keeps its outcome and drops its room and the display
// name of who wrote or invited. The home tenants are served side by side, each one's oldest push
// first, and one that Microsoft asked to wait is left alone meanwhile. A Teams colleague who got as
// many as they may in a minute waits for their turn, and nobody else does. Those still unsent past
// their bound after the push are dropped first: by the home tenant's lane between two calls, or by the
// pass for a home tenant that has none, so that none is dropped while Microsoft may be taking it.
export function makeActivityNotificationWorker(deps: ActivityNotificationWorkerDeps): Worker {
	const { database, logger, stuckAfterMs } = deps;
	const pace = makeActivityNotificationPace();
	return makeWorker({
		database,
		logger,
		lock: ACTIVITY_NOTIFICATION_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs,
		failureMessage: FAILURE_MESSAGE,
		runPass: (isStopping, countFrom) =>
			runLanes({
				fetchDueKeys: async (tenantIdsInLane) => {
					await dropLateActivityNotifications(deps, isOfNoTenantAmong(deps, tenantIdsInLane));
					const tenantIds = await fetchDueTenants(deps);
					return tenantIds.filter((tenantId) => !pace.isHeld(tenantId));
				},
				runLane: (tenantId, isLaneOver) =>
					handleDueEntries(
						async () => {
							await dropLateActivityNotifications(deps, isOfTenant(deps, tenantId));
							return fetchNextDueActivityNotification(deps, tenantId);
						},
						(due) => handleDueActivityNotification(deps, pace, due),
						() => isLaneOver() || pace.isHeld(tenantId)
					),
				reportFailure: (tenantId, error) => {
					reportError(logger, error, { tenantId }, FAILURE_MESSAGE);
				},
				stuckAfterMs,
				isStopping,
				countFrom
			})
	});
}

function isOfTenant(deps: ActivityNotificationWorkerDeps, tenantId: string): SQL {
	return eq(deps.registry.computeTenantId(activityNotifications.tenantId), tenantId);
}

// One whose home tenant nothing names is of none of them.
function isOfNoTenantAmong(
	deps: ActivityNotificationWorkerDeps,
	tenantIds: readonly string[]
): SQL | undefined {
	const tenantId = deps.registry.computeTenantId(activityNotifications.tenantId);
	return or(isNull(tenantId), notInArray(tenantId, [...tenantIds]));
}

// The time of a push past which its activity notification would come too late, by the database's
// clock, which stamped the push.
function makeLatePushBound(deps: ActivityNotificationWorkerDeps): SQL {
	return sql`now() - make_interval(secs => ${deps.maxAgeMs / 1_000})`;
}

// A late activity notification misleads (spec #188): one still unsent past its bound after the
// push is dropped, and counted.
async function dropLateActivityNotifications(
	deps: ActivityNotificationWorkerDeps,
	isInScope: SQL | undefined
): Promise<void> {
	const dropped = await deps.database.db
		.update(activityNotifications)
		.set({ outcome: 'dropped', roomId: null, senderName: null })
		.where(
			and(
				isInScope,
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

// What is due now: without an outcome, within its bound after the push, and past the time of its
// next attempt, if one failed or if it waited for its turn.
function makeDueCondition(deps: ActivityNotificationWorkerDeps): SQL | undefined {
	return and(
		isNull(activityNotifications.outcome),
		gt(activityNotifications.pushedAt, makeLatePushBound(deps)),
		or(
			isNull(activityNotifications.nextAttemptAt),
			lte(activityNotifications.nextAttemptAt, new Date())
		)
	);
}

// The home tenants that have activity notifications due, the one with the oldest push first. One
// whose home tenant nothing names has no app token to go with: it waits for its bound, which drops
// it.
async function fetchDueTenants(deps: ActivityNotificationWorkerDeps): Promise<string[]> {
	const due = deps.database.db
		.select({
			tenantId: deps.registry.computeTenantId(activityNotifications.tenantId).as('home_tenant_id'),
			pushedAt: activityNotifications.pushedAt
		})
		.from(activityNotifications)
		.where(makeDueCondition(deps))
		.as('due');
	const rows = await deps.database.db
		.select({ tenantId: due.tenantId })
		.from(due)
		.groupBy(due.tenantId)
		.orderBy(min(due.pushedAt));
	return rows.flatMap(({ tenantId }) => (tenantId === null ? [] : [tenantId]));
}

// The oldest push that is due in the home tenant, if any. It is read anew before each call, since
// Microsoft's answer to the last one may have taken it past its bound, or its Teams colleague to the
// most they get in a minute.
async function fetchNextDueActivityNotification(
	deps: ActivityNotificationWorkerDeps,
	tenantId: string
): Promise<DueActivityNotification[]> {
	const next = await deps.database.db
		.select({
			id: activityNotifications.id,
			teamsUserId: activityNotifications.teamsUserId,
			eventId: activityNotifications.eventId,
			pairingId: activityNotifications.pairingId,
			kind: activityNotifications.kind,
			roomId: activityNotifications.roomId,
			senderName: activityNotifications.senderName,
			attempts: activityNotifications.attempts
		})
		.from(activityNotifications)
		.where(and(isOfTenant(deps, tenantId), makeDueCondition(deps)))
		.orderBy(activityNotifications.pushedAt)
		.limit(1);
	return next.map((due) => ({ ...due, tenantId }));
}

async function handleDueActivityNotification(
	deps: ActivityNotificationWorkerDeps,
	pace: ActivityNotificationPace,
	due: DueActivityNotification
): Promise<void> {
	const waitMs = await fetchWaitForTurnMs(deps, due);
	if (waitMs > 0) {
		await waitForTurn(deps, due, waitMs);
	} else {
		await sendActivityNotification(deps, pace, due);
	}
}

function isOfColleague(
	deps: ActivityNotificationWorkerDeps,
	{ tenantId, teamsUserId }: DueActivityNotification
): SQL | undefined {
	return and(isOfTenant(deps, tenantId), eq(activityNotifications.teamsUserId, teamsUserId));
}

// By the database's clock, which stamps each sending: a service that starts again counts what it
// sent before.
const A_MINUTE_AGO = sql`now() - interval '1 minute'`;

// How long until the Teams colleague may get this one: until the tenth last of the others they got
// is a minute old. One that Microsoft may have taken without an answer has its turn already, and goes
// again with it.
async function fetchWaitForTurnMs(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification
): Promise<number> {
	const [tenthLast] = await deps.database.db
		.select({
			waitMs:
				sql<number>`extract(epoch from ${activityNotifications.sentAt} - (${A_MINUTE_AGO})) * 1000`.mapWith(
					Number
				)
		})
		.from(activityNotifications)
		.where(
			and(
				isOfColleague(deps, due),
				ne(activityNotifications.id, due.id),
				gt(activityNotifications.sentAt, A_MINUTE_AGO)
			)
		)
		.orderBy(desc(activityNotifications.sentAt))
		.offset(MAX_SENT_IN_A_MINUTE - 1)
		.limit(1);
	return tenthLast?.waitMs ?? 0;
}

// Among those that wait for their turn for one chat, only the latest will go, so that a busy chat
// takes no turn from another: the others end. The one that is left tries again once the turn comes.
async function waitForTurn(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification,
	waitMs: number
): Promise<void> {
	const { roomId } = due;
	if (roomId === null) throw new Error('A due activity notification has no room');
	const waitsForTheChat = and(
		isOfColleague(deps, due),
		eq(activityNotifications.roomId, roomId),
		isNull(activityNotifications.outcome),
		or(isNull(activityNotifications.sentAt), lte(activityNotifications.sentAt, A_MINUTE_AGO))
	);
	const latest = deps.database.db
		.select({ id: activityNotifications.id })
		.from(activityNotifications)
		.where(waitsForTheChat)
		.orderBy(desc(activityNotifications.pushedAt), desc(activityNotifications.id))
		.limit(1);
	const superseded = await deps.database.db
		.update(activityNotifications)
		.set({ outcome: 'superseded', roomId: null, senderName: null })
		.where(and(waitsForTheChat, ne(activityNotifications.id, latest)))
		.returning({
			eventId: activityNotifications.eventId,
			pairingId: activityNotifications.pairingId
		});
	superseded.forEach((ids) => {
		deps.outcomes.inc({ outcome: 'superseded' });
		deps.logger.info({ ...ids, roomId }, 'activity notification superseded');
	});
	await deps.database.db
		.update(activityNotifications)
		.set({ nextAttemptAt: new Date(Date.now() + waitMs) })
		.where(and(eq(activityNotifications.id, due.id), isNull(activityNotifications.outcome)));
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
	const tenant = await deps.registry.findTenant(tenantId);
	const tab = { ...deps.tab, catalogAppId: tenant?.catalogAppId ?? deps.tab.catalogAppId };
	const isAppNotInstalled = await withLogContext(
		{ correlationId: makeMatrixCorrelationId(eventId) },
		async () => {
			const request = makeActivityNotificationRequest(tab, {
				teamsUserId,
				eventId,
				kind,
				roomId,
				senderName
			});
			const sent = await pace.send(tenantId, () =>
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
// gave it, keeps the first, counted once, and one that went meanwhile with its pairing or its home
// tenant needs none.
async function saveOutcome(
	deps: ActivityNotificationWorkerDeps,
	due: DueActivityNotification,
	settlement: Ended,
	ids: ActivityNotificationIds
): Promise<boolean> {
	const { isKept, endedPairings } = await deps.database.db.transaction(async (tx) => {
		// A 404 reads as a Teams colleague Microsoft no longer knows, who gets nothing more: the
		// homeserver drops the pushers of their pairings once the push gateway rejects their
		// pushkeys (spec #188). Graph answered 403 to an object id no tenant holds, which keeps the
		// pairing (docs/decisions.md, 2026-12-18).
		const ended =
			settlement.failure === 'NOT_FOUND'
				? await deletePairings(
						tx,
						deps.registry,
						and(
							eq(deps.registry.computeTenantId(pairings.tenantId), due.tenantId),
							eq(pairings.teamsUserId, due.teamsUserId)
						)
					)
				: [];
		const kept = await tx
			.update(activityNotifications)
			.set({
				outcome: settlement.outcome,
				roomId: null,
				senderName: null,
				...(settlement.outcome === 'sent' ? { sentAt: sql`now()` } : {})
			})
			.where(and(eq(activityNotifications.id, due.id), isNull(activityNotifications.outcome)))
			.returning({ id: activityNotifications.id });
		return { isKept: kept.length > 0, endedPairings: ended };
	});
	countAndLogEnds(deps, endedPairings, 'teams_user_unknown');
	if (!isKept) return false;
	deps.outcomes.inc({ outcome: settlement.outcome });
	if (settlement.outcome === 'sent') deps.logger.info(ids, 'activity notification sent');
	if (settlement.outcome === 'failed') {
		deps.logger.warn({ ...ids, failure: settlement.failure }, 'activity notification failed');
	}
	return true;
}

// The next attempt's time is the service's, which the due ones are read by. Microsoft took nothing
// of what it throttled; of any other that may go again, it may have. One that has an outcome already
// keeps it.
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
		.set({
			attempts,
			nextAttemptAt: new Date(Date.now() + delayMs),
			...(failure === 'RATE_LIMITED' ? {} : { sentAt: sql`now()` })
		})
		.where(and(eq(activityNotifications.id, due.id), isNull(activityNotifications.outcome)))
		.returning({ id: activityNotifications.id });
	if (kept.length === 0) return;
	deps.retries.inc({ operation: SEND_OPERATION });
	deps.logger.warn({ ...ids, failure, attempts, delayMs }, 'activity notification retried');
}
