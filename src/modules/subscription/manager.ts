import { and, asc, eq, isNull, lte, ne, sql } from 'drizzle-orm';

import type { RetrySettings, SubscriptionSettings } from '../../config.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import type { LinkAccess, NotificationUrls, Subscription } from '../../product/port.js';
import {
	computeLinkNextAttempt,
	countRateLimited,
	countRetry,
	isTemporary,
	makeFailedCall,
	type FailedCall,
	type TemporaryFailure
} from '../bridging/retry.js';
import { requestCatchUps } from '../catch-up/catch-ups.js';
import type { CatchUpRequestReason } from '../catch-up/schema.js';
import { refreshLinkAccess } from '../link/access.js';
import { breakLink, type LinkBreakDeps } from '../link/breaks.js';
import { links } from '../link/schema.js';
import {
	countSubscriptionCall,
	deleteSubscriptionWithAccess,
	logSubscriptionDeletion,
	requestSubscriptionDeletion,
	type SubscriptionCallDeps,
	type SubscriptionOperation
} from './calls.js';
import { applyLifecycleEvents } from './lifecycle.js';
import { SUBSCRIPTION_STATES, subscriptions } from './schema.js';
import { makeClientState, type ClientState } from './subscriptions.js';

const MANAGER_LOCK = 'twake-teams-connect:subscription-manager';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
// How long before a subscription expires its last attempt comes, for the call to reach Graph, and
// the shortest wait in its last minute.
const EXPIRY_MARGIN_MS = 60_000;
const MIN_LAST_WAIT_MS = 1_000;

export interface SubscriptionManagerDeps extends SubscriptionCallDeps, LinkBreakDeps {
	readonly database: DatabaseHandle;
	readonly settings: SubscriptionSettings;
	readonly retries: RetrySettings;
	readonly urls: NotificationUrls;
	readonly stuckAfterMs: number;
}

type SubscriptionRow = typeof subscriptions.$inferSelect;
type LinkRow = typeof links.$inferSelect;

// What Graph gave: a renewed subscription keeps the clientState Graph holds, and a created one
// comes with a new one.
type Kept =
	| { readonly operation: 'renew'; readonly subscription: Subscription }
	| {
			readonly operation: 'create';
			readonly subscription: Subscription;
			readonly clientState: ClientState;
	  };

// Keeps one subscription per link at Graph: creates it once the link is made, renews it with a
// freshly refreshed token at each renewal interval and at once on reauthorizationRequired, and
// creates a new one when Graph has lost it.
export function makeSubscriptionManager(deps: SubscriptionManagerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: MANAGER_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'subscription manager pass failed',
		runPass: async (isStopping) => {
			await applyLifecycleEvents(deps);
			await keepSubscriptions(deps, isStopping);
			await updateGauges(deps);
		}
	});
}

async function keepSubscriptions(
	deps: SubscriptionManagerDeps,
	isStopping: () => boolean
): Promise<void> {
	const due = await deps.database.db
		.select({ subscription: subscriptions, link: links })
		.from(subscriptions)
		.innerJoin(links, eq(links.id, subscriptions.linkId))
		.where(
			and(
				ne(subscriptions.state, 'unsupported'),
				lte(subscriptions.nextAttemptAt, new Date()),
				// A broken link's refresh token no longer serves: its relink makes a subscription again.
				isNull(links.brokenAt)
			)
		)
		.orderBy(asc(subscriptions.nextAttemptAt))
		.limit(BATCH_SIZE);
	for (const { subscription, link } of due) {
		if (isStopping()) return;
		await keep(deps, subscription, link);
	}
}

async function keep(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	link: LinkRow
): Promise<void> {
	const ids = makeIds(subscription);
	const operation: SubscriptionOperation =
		subscription.subscriptionId === null ? 'create' : 'renew';
	try {
		const fresh = await refreshLinkAccess(deps, subscription.linkId, ids);
		if (fresh.kind === 'failed') {
			// The refresh counted its own 429, where the token endpoint answered.
			countSubscriptionCall(deps.metrics, operation, { ok: false, failure: fresh.failure });
			await saveFailure(deps, subscription, link, ids, makeFailedCall('refreshAccess', fresh));
			return;
		}
		if (fresh.kind === 'ended') {
			// The link ended after this pass read it. Unlink deletes the subscription too, but with the
			// refresh token it read, which this refresh may have used up.
			if (fresh.access !== null && subscription.subscriptionId !== null) {
				await deleteSubscriptionWithAccess(deps, fresh.access, subscription.subscriptionId, ids);
			}
			return;
		}
		const refused = await deleteReplacedSubscription(deps, subscription, fresh.access, ids);
		if (refused !== null) {
			await saveFailure(deps, subscription, link, ids, refused);
			return;
		}
		const kept = await renewOrCreate(deps, subscription, link, fresh.access, ids);
		if (!kept.ok) {
			await saveFailure(deps, subscription, link, ids, kept.call);
			return;
		}
		await saveKept(deps, subscription, fresh.access, kept.value, ids);
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'subscription call failed');
		deps.metrics.subscriptionCalls.inc({ operation, result: 'failed' });
		await postpone(deps, subscription, ids, { reason: 'error', call: null });
	}
}

// The subscription a relink replaced goes before the next one comes, so that Graph holds one for
// the link. A delete Teams throttled, or that may pass later, goes again when the manager next
// keeps the link's subscription, at its renewal: the next one comes meanwhile, since the webhook
// drops what the one before sends. One Graph refused otherwise expires on its own. A delete whose
// access token Microsoft refused broke the link (breaking-adapter.ts), and is the failed call the
// pass ends with: the next call would meet the same refusal, and the relink, which keeps the
// replaced subscription's id, deletes it with its own access.
async function deleteReplacedSubscription(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	access: LinkAccess,
	ids: LogIds
): Promise<FailedCall | null> {
	const replaced = subscription.replacedSubscriptionId;
	if (replaced === null) return null;
	const replacedIds = { ...ids, subscriptionId: replaced };
	const deleted = await requestSubscriptionDeletion(deps, access, replaced);
	if (!deleted.ok && deleted.failure === 'SIGN_IN_REQUIRED') {
		return makeFailedCall('deleteSubscription', deleted);
	}
	if (!deleted.ok && isTemporary(deleted.failure)) {
		countRetry(deps.metrics, makeFailedCall('deleteSubscription', deleted));
		deps.logger.warn(
			{ ...replacedIds, failure: deleted.failure },
			'subscription deletion postponed'
		);
		return null;
	}
	logSubscriptionDeletion(deps.logger, deleted, replacedIds);
	await deps.database.db
		.update(subscriptions)
		.set({ replacedSubscriptionId: null })
		.where(
			and(
				eq(subscriptions.linkId, subscription.linkId),
				eq(subscriptions.replacedSubscriptionId, replaced)
			)
		);
	return null;
}

// A subscription Graph no longer has is created again, with a new clientState. A failure names
// the call that met it, a 429 counted where Teams answered.
async function renewOrCreate(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	link: LinkRow,
	access: LinkAccess,
	ids: LogIds
): Promise<
	{ readonly ok: true; readonly value: Kept } | { readonly ok: false; readonly call: FailedCall }
> {
	const expiresAt = new Date(Date.now() + deps.settings.lifetimeMs);
	if (subscription.subscriptionId !== null) {
		const renewed = await deps.adapter.renewSubscription(
			access,
			subscription.subscriptionId,
			expiresAt
		);
		countSubscriptionCall(deps.metrics, 'renew', renewed);
		if (renewed.ok) return { ok: true, value: { operation: 'renew', subscription: renewed.value } };
		const call = makeFailedCall('renewSubscription', renewed);
		countRateLimited(deps.metrics, call);
		if (renewed.failure !== 'NOT_FOUND') return { ok: false, call };
		deps.logger.info(ids, 'subscription not found at its renewal');
	}
	// The members of a chat tell whether the bridge relays its messages: a link that cannot list
	// them cannot receive Teams messages either.
	const capabilities = await deps.adapter.listCapabilities(link);
	if (!capabilities.ok)
		return { ok: false, call: makeFailedCall('listCapabilities', capabilities) };
	if (!capabilities.value.includes('listMembers')) {
		return { ok: false, call: makeFailedCall('listCapabilities', { failure: 'UNSUPPORTED' }) };
	}
	const clientState = makeClientState(deps.secretBox, subscription.linkId);
	const created = await deps.adapter.createSubscription(access, {
		...deps.urls,
		clientState: clientState.value,
		expiresAt
	});
	countSubscriptionCall(deps.metrics, 'create', created);
	if (!created.ok) {
		const call = makeFailedCall('createSubscription', created);
		countRateLimited(deps.metrics, call);
		return { ok: false, call };
	}
	return { ok: true, value: { operation: 'create', subscription: created.value, clientState } };
}

// Under the link's lock, which unlink takes too: a link that ended meanwhile has the subscription
// deleted at once, with the access token in hand.
async function saveKept(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	access: LinkAccess,
	kept: Kept,
	ids: LogIds
): Promise<void> {
	const now = Date.now();
	const { id, expiresAt } = kept.subscription;
	const clientState =
		kept.operation === 'create'
			? { clientState: kept.clientState.sealed.ciphertext, keyId: kept.clientState.sealed.keyId }
			: {};
	const catchUpReason = computeCatchUpReason(subscription, kept);
	const lasts = await deps.database.db.transaction(async (tx) => {
		const [link] = await tx
			.select({ id: links.id })
			.from(links)
			.where(eq(links.id, subscription.linkId))
			.for('update');
		if (link === undefined) return false;
		await tx
			.update(subscriptions)
			.set({
				subscriptionId: id,
				...clientState,
				state: 'active',
				expiresAt,
				renewedAt: new Date(now),
				attempts: 0,
				nextAttemptAt: new Date(now + deps.settings.renewalMs),
				teamsFailedAt: null
			})
			.where(eq(subscriptions.linkId, subscription.linkId));
		if (catchUpReason !== null) {
			await requestCatchUps(tx, [subscription.linkId], catchUpReason);
		}
		return true;
	});
	const logged = { ...ids, subscriptionId: id, expiresAt: expiresAt.toISOString() };
	if (!lasts) {
		deps.logger.info(logged, 'subscription of an ended link');
		await deleteSubscriptionWithAccess(deps, access, id, { ...ids, subscriptionId: id });
		return;
	}
	if (catchUpReason !== null) {
		deps.logger.info({ ...ids, subscriptionId: id, reason: catchUpReason }, 'catch-up requested');
	}
	deps.logger.info(
		logged,
		kept.operation === 'create' ? 'subscription created' : 'subscription renewed'
	);
}

// A created subscription asks for a catch-up, since Graph notified nothing to the link before it:
// the link's first, which no renewal saved before, for the messages since the time of linking;
// any later one, for those since the one before ended.
function computeCatchUpReason(
	subscription: SubscriptionRow,
	kept: Kept
): CatchUpRequestReason | null {
	if (kept.operation !== 'create') return null;
	return subscription.renewedAt === null ? 'linking' : 'resubscription';
}

// A link that cannot receive events keeps no subscription, and the bridge bot tells the user
// once, where it confirmed the link. A link past a quota of subscriptions breaks: trying again
// would meet the quota until someone frees it, and the relink makes the subscription again. Any
// other failure is tried again.
async function saveFailure(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	link: LinkRow,
	ids: LogIds,
	call: FailedCall
): Promise<void> {
	if (call.failure === 'QUOTA_REACHED') {
		await breakLink(deps, link, ids, call.failure);
		return;
	}
	if (call.failure !== 'UNSUPPORTED') {
		await postpone(deps, subscription, ids, { reason: `${call.operation} ${call.failure}`, call });
		return;
	}
	await deps.database.db.transaction(async (tx) => {
		await tx
			.update(subscriptions)
			.set({
				state: 'unsupported',
				subscriptionId: null,
				clientState: null,
				keyId: null,
				expiresAt: null
			})
			.where(eq(subscriptions.linkId, subscription.linkId));
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: link.roomId,
			notice: {
				kind: 'cannotReceiveEvents',
				tenant: deps.linkNotices.findTenantName(link.tenantId)
			},
			audience: { kind: 'person', matrixUserId: link.matrixUserId }
		});
	});
	deps.linkNotices.onNoticeQueued();
	deps.logger.info(ids, 'link cannot receive events');
}

// A call that may pass later goes again within the retry bounds (#9), then the subscription waits
// for a backoff up to its renewal interval (retry.ts), as long as the link lasts: a link has no
// other way to receive its messages, and a refusal at a restart of the bridge, such as a
// notification URL that failed its validation, may pass a second later. An active subscription is
// tried again before it expires, whatever the wait.
async function postpone(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	ids: LogIds,
	cause: TemporaryFailure
): Promise<void> {
	const next = computeLinkNextAttempt(deps.retries, subscription, cause, deps.settings.renewalMs);
	if (next.isRetried) countRetry(deps.metrics, cause.call);
	const { attempts, teamsFailedAt } = next;
	const delayMs = computeWaitBeforeExpiry(subscription, next.delayMs);
	await deps.database.db
		.update(subscriptions)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs), teamsFailedAt })
		.where(eq(subscriptions.linkId, subscription.linkId));
	deps.logger.warn(
		{ ...ids, reason: cause.reason, attempts, delayMs },
		'subscription call postponed'
	);
}

// The wait, cut so that the next attempt comes a minute before the subscription expires, and in
// its last minute halfway to its expiry, a second at least: once a subscription lapses, its link
// receives nothing until a new one is created.
function computeWaitBeforeExpiry(subscription: SubscriptionRow, delayMs: number): number {
	if (subscription.expiresAt === null) return delayMs;
	const leftMs = subscription.expiresAt.getTime() - Date.now();
	if (leftMs <= 0) return delayMs;
	const cutMs =
		leftMs > EXPIRY_MARGIN_MS
			? leftMs - EXPIRY_MARGIN_MS
			: Math.max(MIN_LAST_WAIT_MS, Math.round(leftMs / 2));
	return Math.min(delayMs, cutMs);
}

async function updateGauges(deps: SubscriptionManagerDeps): Promise<void> {
	const { db } = deps.database;
	const byState = await db
		.select({ state: subscriptions.state, count: sql<number>`count(*)::int` })
		.from(subscriptions)
		.groupBy(subscriptions.state);
	for (const state of SUBSCRIPTION_STATES) {
		const counted = byState.find((row) => row.state === state);
		deps.metrics.subscriptions.set({ state }, counted?.count ?? 0);
	}
}

function makeIds(subscription: SubscriptionRow): LogIds {
	const { linkId, subscriptionId } = subscription;
	return subscriptionId === null ? { linkId } : { linkId, subscriptionId };
}
