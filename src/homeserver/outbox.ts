import { asc, eq, sql } from 'drizzle-orm';

import type { DatabaseHandle, DatabaseTransaction } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import type { Metrics } from '../infra/metrics.js';
import { computeBackoffMs, makeWorker, type Worker } from '../infra/worker.js';
import { parseNotice, renderNotice, type Notice } from '../notices.js';
import type { HomeserverCallResult, HomeserverGateway } from './gateway.js';
import { homeserverOutbox } from './schema.js';

const RELAY_LOCK = 'twake-teams-connect:homeserver-outbox';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

// A notice may answer an event of its room, as a reply to it.
export type HomeserverAction =
	| { readonly kind: 'join'; readonly roomId: string }
	| { readonly kind: 'leave'; readonly roomId: string }
	| {
			readonly kind: 'notice';
			readonly roomId: string;
			readonly notice: Notice;
			readonly inReplyTo?: string;
	  }
	| { readonly kind: 'revokeInvite'; readonly roomId: string; readonly invitee: string }
	| { readonly kind: 'declineInvite'; readonly roomId: string; readonly invitee: string };

type OutboxRow = typeof homeserverOutbox.$inferSelect;

// Written in the database transaction that applies a homeserver transaction, with its id.
export async function enqueueHomeserverAction(
	tx: DatabaseTransaction,
	action: HomeserverAction
): Promise<void> {
	await tx.insert(homeserverOutbox).values({
		kind: action.kind,
		roomId: action.roomId,
		notice: action.kind === 'notice' ? action.notice : null,
		inReplyTo: action.kind === 'notice' ? (action.inReplyTo ?? null) : null,
		invitee:
			action.kind === 'revokeInvite' || action.kind === 'declineInvite' ? action.invitee : null
	});
}

export interface OutboxRelayDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly logger: Logger;
	readonly metrics: Metrics;
	readonly stuckAfterMs: number;
}

// Runs the outbox's calls in id order, so that a room's join comes before its notices. A call
// that fails for now stops the pass rather than letting later calls overtake it. Every call can
// run twice: joins and leaves are idempotent, a notice keeps its Matrix transaction id, and a
// revocation calls nothing for an invitee already out of the room.
export function makeHomeserverOutboxRelay(deps: OutboxRelayDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: RELAY_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'homeserver outbox pass failed',
		runPass: (isStopping) => relay(deps, isStopping)
	});
}

async function relay(deps: OutboxRelayDeps, isStopping: () => boolean): Promise<void> {
	const { db } = deps.database;
	const rows = await db
		.select()
		.from(homeserverOutbox)
		.where(eq(homeserverOutbox.state, 'pending'))
		.orderBy(asc(homeserverOutbox.id))
		.limit(BATCH_SIZE);
	for (const row of rows) {
		if (isStopping() || row.nextAttemptAt.getTime() > Date.now()) break;
		if ((await perform(deps, row)) === 'stop') break;
	}
	const [pending] = await db
		.select({ count: sql<number>`count(*)::int` })
		.from(homeserverOutbox)
		.where(eq(homeserverOutbox.state, 'pending'));
	deps.metrics.homeserverOutboxPending.set(pending?.count ?? 0);
}

async function perform(deps: OutboxRelayDeps, row: OutboxRow): Promise<'continue' | 'stop'> {
	const { logger, metrics } = deps;
	const ids = { outboxId: row.id, roomId: row.roomId, kind: row.kind };
	const result = await call(deps.gateway, row);
	if (result === null) {
		await finish(deps.database, row.id, 'failed');
		logger.error(ids, 'homeserver outbox entry unreadable');
		return 'continue';
	}
	if (result.ok) {
		await finish(deps.database, row.id, 'done');
		metrics.homeserverActions.inc({ kind: row.kind, outcome: 'done' });
		logger.info(ids, 'homeserver call done');
		return 'continue';
	}
	const failure = { status: result.failure.status, errcode: result.failure.errcode };
	if (result.failure.kind === 'permanent') {
		await finish(deps.database, row.id, 'failed');
		metrics.homeserverActions.inc({ kind: row.kind, outcome: 'failed' });
		logger.warn({ ...ids, ...failure }, 'homeserver call refused');
		return 'continue';
	}
	const delayMs = computeBackoffMs(row.attempts, MAX_BACKOFF_MS);
	await deps.database.db
		.update(homeserverOutbox)
		.set({ attempts: row.attempts + 1, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(homeserverOutbox.id, row.id));
	metrics.homeserverActions.inc({ kind: row.kind, outcome: 'retried' });
	logger.warn(
		{ ...ids, ...failure, attempts: row.attempts + 1, delayMs },
		'homeserver call retried'
	);
	return 'stop';
}

async function call(
	gateway: HomeserverGateway,
	row: OutboxRow
): Promise<HomeserverCallResult | null> {
	switch (row.kind) {
		case 'join':
			return gateway.joinRoom(row.roomId);
		case 'leave':
			return gateway.leaveRoom(row.roomId);
		case 'notice': {
			const notice = parseNotice(row.notice);
			if (notice === null) return null;
			return gateway.sendNotice(
				row.roomId,
				renderNotice(notice),
				row.matrixTransactionId,
				row.inReplyTo,
				null
			);
		}
		case 'revokeInvite': {
			if (row.invitee === null) return null;
			// The bridge bot says the invite is revoked once it is, and never over an invite that stands.
			const revoked = await gateway.revokeInvite(row.roomId, row.invitee);
			if (!revoked.ok) return revoked;
			return gateway.sendNotice(
				row.roomId,
				renderNotice({ kind: 'inviteRevoked' }),
				row.matrixTransactionId,
				null,
				null
			);
		}
		case 'declineInvite':
			return row.invitee === null ? null : gateway.leaveRoomAsGhost(row.invitee, row.roomId);
	}
}

// A finished call keeps no parameters: a sign-in URL, an email address or an invitee stays in the
// database only while its call waits.
async function finish(
	database: DatabaseHandle,
	id: number,
	state: 'done' | 'failed'
): Promise<void> {
	await database.db
		.update(homeserverOutbox)
		.set({ state, finishedAt: new Date(), notice: null, invitee: null })
		.where(eq(homeserverOutbox.id, id));
}
