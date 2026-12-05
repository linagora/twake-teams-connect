import { and, asc, eq, lte, ne, sql } from 'drizzle-orm';

import type { SubscriptionSettings } from '../../config.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { computeBackoffMs, makeWorker, type Worker } from '../../infra/worker.js';
import type {
	AdapterFailure,
	AdapterResult,
	LinkAccess,
	NotificationUrls,
	Subscription
} from '../../product/port.js';
import { inbox } from '../inbox/schema.js';
import { fetchFreshAccess, getLinkCredentials, sealRefreshToken } from '../link/refresh-token.js';
import { links } from '../link/schema.js';
import {
	countSubscriptionCall,
	deleteSubscriptionWithAccess,
	type SubscriptionCallDeps,
	type SubscriptionOperation
} from './calls.js';
import { applyLifecycleEvents } from './lifecycle.js';
import { SUBSCRIPTION_STATES, subscriptions } from './schema.js';
import { makeClientState, type ClientState } from './subscriptions.js';

const MANAGER_LOCK = 'twake-teams-connect:subscription-manager';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;

export interface SubscriptionManagerDeps extends SubscriptionCallDeps {
	readonly database: DatabaseHandle;
	readonly settings: SubscriptionSettings;
	readonly urls: NotificationUrls;
	readonly stuckAfterMs: number;
	// The name the bridge bot gives the tenant.
	readonly findTenantName: (tenantId: string) => string;
	// A notice waits in the homeserver outbox.
	readonly onNoticeQueued: () => void;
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
// creates a new one when Graph has lost it. Until the inbox has a worker of its own, it also counts
// the inbox.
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
			and(ne(subscriptions.state, 'unsupported'), lte(subscriptions.nextAttemptAt, new Date()))
		)
		.orderBy(asc(subscriptions.nextAttemptAt))
		.limit(BATCH_SIZE);
	for (const { subscription, link } of due) {
		if (isStopping()) return;
		await keep(deps, subscription, link);
	}
}

// The new refresh token is stored before the access token serves: Entra replaces it on every use.
async function keep(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	link: LinkRow
): Promise<void> {
	const ids = makeIds(subscription);
	const operation: SubscriptionOperation =
		subscription.subscriptionId === null ? 'create' : 'renew';
	try {
		const refreshed = await fetchFreshAccess(deps, getLinkCredentials(link), ids);
		if (!refreshed.ok) {
			countSubscriptionCall(deps.metrics, operation, refreshed);
			await saveFailure(deps, subscription, link, ids, refreshed.failure);
			return;
		}
		const { access, refreshToken } = refreshed.value;
		if (!(await saveRefreshToken(deps, link, refreshToken))) {
			// The link ended after this pass read it. Unlink deletes the subscription too, but with the
			// refresh token it read, which this refresh may have used up.
			if (subscription.subscriptionId !== null) {
				await deleteSubscriptionWithAccess(deps, access, subscription.subscriptionId, ids);
			}
			return;
		}
		const kept = await renewOrCreate(deps, subscription, access, ids);
		if (!kept.ok) {
			await saveFailure(deps, subscription, link, ids, kept.failure);
			return;
		}
		await saveKept(deps, subscription, access, kept.value, ids);
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'subscription call failed');
		deps.metrics.subscriptionCalls.inc({ operation, result: 'failed' });
		await postpone(deps, subscription, ids, 'failed');
	}
}

// A subscription Graph no longer has is created again, with a new clientState.
async function renewOrCreate(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	access: LinkAccess,
	ids: LogIds
): Promise<AdapterResult<Kept>> {
	const expiresAt = new Date(Date.now() + deps.settings.lifetimeMs);
	if (subscription.subscriptionId !== null) {
		const renewed = await deps.adapter.renewSubscription(
			access,
			subscription.subscriptionId,
			expiresAt
		);
		countSubscriptionCall(deps.metrics, 'renew', renewed);
		if (renewed.ok) return { ok: true, value: { operation: 'renew', subscription: renewed.value } };
		if (renewed.failure !== 'NOT_FOUND') return renewed;
		deps.logger.info(ids, 'subscription not found at its renewal');
	}
	const clientState = makeClientState(deps.secretBox, subscription.linkId);
	const created = await deps.adapter.createSubscription(access, {
		...deps.urls,
		clientState: clientState.value,
		expiresAt
	});
	countSubscriptionCall(deps.metrics, 'create', created);
	if (!created.ok) return created;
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
				nextAttemptAt: new Date(now + deps.settings.renewalMs)
			})
			.where(eq(subscriptions.linkId, subscription.linkId));
		return true;
	});
	const logged = { ...ids, subscriptionId: id, expiresAt: expiresAt.toISOString() };
	if (!lasts) {
		deps.logger.info(logged, 'subscription of an ended link');
		await deleteSubscriptionWithAccess(deps, access, id, { ...ids, subscriptionId: id });
		return;
	}
	deps.logger.info(
		logged,
		kept.operation === 'create' ? 'subscription created' : 'subscription renewed'
	);
}

// A link that cannot receive events keeps no subscription, and the bridge bot tells the user
// once, where it confirmed the link; any other failure is tried again.
async function saveFailure(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	link: LinkRow,
	ids: LogIds,
	failure: AdapterFailure
): Promise<void> {
	if (failure !== 'UNSUPPORTED') {
		await postpone(deps, subscription, ids, failure);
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
			notice: { kind: 'cannotReceiveEvents', tenant: deps.findTenantName(link.tenantId) }
		});
	});
	deps.onNoticeQueued();
	deps.logger.info(ids, 'link cannot receive events');
}

// Soon after a first failure, then less and less often, but at least once per renewal interval.
async function postpone(
	deps: SubscriptionManagerDeps,
	subscription: SubscriptionRow,
	ids: LogIds,
	failure: AdapterFailure | 'failed'
): Promise<void> {
	const attempts = subscription.attempts + 1;
	const delayMs = computeBackoffMs(subscription.attempts, deps.settings.renewalMs);
	await deps.database.db
		.update(subscriptions)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(subscriptions.linkId, subscription.linkId));
	deps.logger.warn({ ...ids, failure, attempts, delayMs }, 'subscription call postponed');
}

// Tells whether the link still lasts. Unlink deletes the link's row under its lock, which this
// update waits for.
async function saveRefreshToken(
	deps: SubscriptionManagerDeps,
	link: LinkRow,
	refreshToken: string
): Promise<boolean> {
	const sealed = sealRefreshToken(deps.secretBox, link, refreshToken);
	const updated = await deps.database.db
		.update(links)
		.set({ refreshToken: sealed.ciphertext, keyId: sealed.keyId })
		.where(eq(links.id, link.id))
		.returning({ id: links.id });
	return updated.length > 0;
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
	const [pending] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(inbox)
		.where(eq(inbox.state, 'pending'));
	deps.metrics.inboxPending.set(pending?.count ?? 0);
}

function makeIds(subscription: SubscriptionRow): LogIds {
	const { linkId, subscriptionId } = subscription;
	return subscriptionId === null ? { linkId } : { linkId, subscriptionId };
}
