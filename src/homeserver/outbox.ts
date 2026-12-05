import { asc, eq, sql } from 'drizzle-orm';
import { setTimeout as sleep } from 'node:timers/promises';

import {
	withAdvisoryLockIfFree,
	type DatabaseHandle,
	type DatabaseTransaction
} from '../infra/db.js';
import { reportError } from '../infra/errors.js';
import type { Logger } from '../infra/logger.js';
import type { Metrics } from '../infra/metrics.js';
import { parseNotice, renderNotice, type Notice } from '../notices.js';
import type { HomeserverCallResult, HomeserverGateway } from './gateway.js';
import { homeserverOutbox } from './schema.js';

const RELAY_LOCK = 'twake-teams-connect:homeserver-outbox';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const STUCK_AFTER_MS = 120_000;

export type HomeserverAction =
	| { readonly kind: 'join'; readonly roomId: string }
	| { readonly kind: 'leave'; readonly roomId: string }
	| { readonly kind: 'notice'; readonly roomId: string; readonly notice: Notice };

type OutboxRow = typeof homeserverOutbox.$inferSelect;

// Written in the database transaction that applies a homeserver transaction, with its id.
export async function enqueueHomeserverAction(
	tx: DatabaseTransaction,
	action: HomeserverAction
): Promise<void> {
	await tx.insert(homeserverOutbox).values({
		kind: action.kind,
		roomId: action.roomId,
		notice: action.kind === 'notice' ? action.notice : null
	});
}

export interface OutboxRelayDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly logger: Logger;
	readonly metrics: Metrics;
}

// Runs the outbox's calls in id order, so that a room's join comes before its notices. A call
// that fails for now stops the pass rather than letting later calls overtake it. Every call can
// run twice: joins and leaves are idempotent, and a notice keeps its Matrix transaction id.
export class HomeserverOutboxRelay {
	readonly #deps: OutboxRelayDeps;
	#loop: Promise<void> | null = null;
	#stopping = false;
	#wakeRequested = false;
	#wake: AbortController = new AbortController();
	#passStartedAt: number | null = null;

	constructor(deps: OutboxRelayDeps) {
		this.#deps = deps;
	}

	start(): void {
		this.#loop = this.#run();
	}

	wake(): void {
		this.#wakeRequested = true;
		this.#wake.abort();
	}

	isStuck(): boolean {
		return this.#passStartedAt !== null && Date.now() - this.#passStartedAt > STUCK_AFTER_MS;
	}

	// Lets the call in flight finish, then stops.
	async stop(): Promise<void> {
		this.#stopping = true;
		this.#wake.abort();
		await this.#loop;
	}

	async #run(): Promise<void> {
		while (!this.#stopping) {
			this.#wakeRequested = false;
			await this.#runPass();
			if (!this.#wakeRequested) await this.#sleep(POLL_INTERVAL_MS);
		}
	}

	async #sleep(durationMs: number): Promise<void> {
		this.#wake = new AbortController();
		try {
			await sleep(durationMs, null, { signal: this.#wake.signal });
		} catch {
			this.#wakeRequested = true;
		}
	}

	async #runPass(): Promise<void> {
		this.#passStartedAt = Date.now();
		try {
			await withAdvisoryLockIfFree(this.#deps.database.sql, RELAY_LOCK, () => this.#relay());
		} catch (error: unknown) {
			reportError(this.#deps.logger, error, {}, 'homeserver outbox pass failed');
		} finally {
			this.#passStartedAt = null;
		}
	}

	async #relay(): Promise<void> {
		const { db } = this.#deps.database;
		const rows = await db
			.select()
			.from(homeserverOutbox)
			.where(eq(homeserverOutbox.state, 'pending'))
			.orderBy(asc(homeserverOutbox.id))
			.limit(BATCH_SIZE);
		for (const row of rows) {
			if (this.#stopping || row.nextAttemptAt.getTime() > Date.now()) break;
			if ((await this.#perform(row)) === 'stop') break;
		}
		const [pending] = await db
			.select({ count: sql<number>`count(*)::int` })
			.from(homeserverOutbox)
			.where(eq(homeserverOutbox.state, 'pending'));
		this.#deps.metrics.homeserverOutboxPending.set(pending?.count ?? 0);
	}

	async #perform(row: OutboxRow): Promise<'continue' | 'stop'> {
		const { logger, metrics } = this.#deps;
		const ids = { outboxId: row.id, roomId: row.roomId, kind: row.kind };
		const result = await this.#call(row);
		if (result === null) {
			await this.#finish(row.id, 'failed');
			logger.error(ids, 'homeserver outbox entry unreadable');
			return 'continue';
		}
		if (result.ok) {
			await this.#finish(row.id, 'done');
			metrics.homeserverActions.inc({ kind: row.kind, outcome: 'done' });
			logger.info(ids, 'homeserver call done');
			return 'continue';
		}
		const failure = { status: result.failure.status, errcode: result.failure.errcode };
		if (result.failure.kind === 'permanent') {
			await this.#finish(row.id, 'failed');
			metrics.homeserverActions.inc({ kind: row.kind, outcome: 'failed' });
			logger.warn({ ...ids, ...failure }, 'homeserver call refused');
			return 'continue';
		}
		const delayMs = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** row.attempts);
		await this.#deps.database.db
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

	async #call(row: OutboxRow): Promise<HomeserverCallResult | null> {
		const { gateway } = this.#deps;
		switch (row.kind) {
			case 'join':
				return gateway.joinRoom(row.roomId);
			case 'leave':
				return gateway.leaveRoom(row.roomId);
			case 'notice': {
				const notice = parseNotice(row.notice);
				if (notice === null) return null;
				return gateway.sendNotice(row.roomId, renderNotice(notice), row.matrixTransactionId);
			}
		}
	}

	// A finished call keeps no notice parameters: a sign-in URL or an email address stays in the
	// database only while its notice waits.
	async #finish(id: number, state: 'done' | 'failed'): Promise<void> {
		await this.#deps.database.db
			.update(homeserverOutbox)
			.set({ state, finishedAt: new Date(), notice: null })
			.where(eq(homeserverOutbox.id, id));
	}
}
