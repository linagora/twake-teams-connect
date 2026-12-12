import { and, asc, eq, isNull, lte, or, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { LinkAccess, ListedMessage, Period } from '../../product/port.js';
import {
	computeLinkNextAttempt,
	countRateLimited,
	countRetry,
	isTemporary,
	makeFailedCall,
	type FailedCall
} from '../bridging/retry.js';
import { saveCaughtUpChanges, type CaughtUpChange } from '../inbox/caught-up.js';
import { refreshLinkAccess, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { catchUps } from './schema.js';

const CATCH_UP_LOCK = 'twake-teams-connect:catch-up';
const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 1_000;
const RECONCILIATION = 'reconciliation';

export interface CatchUpWorkerDeps extends LinkAccessDeps {
	readonly retries: RetrySettings;
	readonly reconciliationMs: number;
	readonly stuckAfterMs: number;
	// What a read stored waits in the inbox.
	readonly onStored: () => void;
}

type CatchUpRow = typeof catchUps.$inferSelect;

interface DueCatchUp {
	readonly catchUp: CatchUpRow;
	readonly linkedAt: Date;
}

// The end of a read's period, and the chats it has yet to read.
interface Reading {
	readonly readingUntil: Date;
	readonly chatsToRead: readonly string[];
}

interface ChatReading {
	readonly linkId: string;
	readonly linkedAt: Date;
	readonly access: LinkAccess;
	readonly period: Period;
	readonly ids: LogIds;
}

// A chat's read stored its changes, or struck the chat off when Teams refused it; the link ended
// meanwhile; or a call that may pass later failed, and the read waits for its next attempt.
type ChatRead =
	| { readonly kind: 'stored' }
	| { readonly kind: 'ended' }
	| { readonly kind: 'failed'; readonly call: FailedCall };

// A change, at the time Teams made it.
interface TimedChange extends CaughtUpChange {
	readonly at: Date;
}

// Teams has no missed event (ADR 0005): once a day, the reconciliation reads each link's chats
// whose last message came after its cursor, and their messages modified since, within a period
// that ends when the read starts. What it reads goes to the inbox as notifications would have,
// and the inbox worker relays it once: the message map tells a message it carried already.
export function makeCatchUpWorker(deps: CatchUpWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CATCH_UP_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'catch-up pass failed',
		runPass: async (isStopping) => {
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			await handleDueEntries(
				() => fetchDueCatchUps(deps),
				(due) => catchUp(deps, due, isOver),
				isOver
			);
		}
	});
}

async function fetchDueCatchUps(deps: CatchUpWorkerDeps): Promise<DueCatchUp[]> {
	const now = new Date();
	const reconciledBefore = new Date(now.getTime() - deps.reconciliationMs);
	return deps.database.db
		.select({ catchUp: catchUps, linkedAt: links.linkedAt })
		.from(catchUps)
		.innerJoin(links, eq(links.id, catchUps.linkId))
		.where(
			or(
				lte(catchUps.nextAttemptAt, now),
				and(isNull(catchUps.nextAttemptAt), lte(catchUps.cursor, reconciledBefore))
			)
		)
		.orderBy(asc(catchUps.cursor))
		.limit(BATCH_SIZE);
}

async function catchUp(
	deps: CatchUpWorkerDeps,
	{ catchUp: row, linkedAt }: DueCatchUp,
	isOver: () => boolean
): Promise<void> {
	const ids: LogIds = { linkId: row.linkId };
	try {
		const fresh = await refreshLinkAccess(deps, row.linkId, ids);
		// An ended link took its catch-up with it.
		if (fresh.kind === 'ended') return;
		if (fresh.kind === 'failed') {
			await postpone(deps, row, ids, makeFailedCall('refreshAccess', fresh));
			return;
		}
		const resumed = findReading(row);
		const started =
			resumed === null
				? await startReading(deps, row, fresh.access)
				: { ok: true as const, value: resumed };
		if (!started.ok) {
			await postpone(deps, row, ids, started.call);
			return;
		}
		const { readingUntil, chatsToRead } = started.value;
		const period: Period = { after: row.cursor, before: readingUntil };
		const reading: ChatReading = {
			linkId: row.linkId,
			linkedAt,
			access: fresh.access,
			period,
			ids
		};
		for (const chatId of chatsToRead) {
			if (isOver()) {
				await leaveForNextPass(deps, row.linkId);
				return;
			}
			const read = await readChat(deps, reading, chatId);
			if (read.kind === 'ended') return;
			if (read.kind === 'failed') {
				await postpone(deps, row, ids, read.call);
				return;
			}
		}
		await finishReading(deps, row.linkId, readingUntil, ids);
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'catch-up failed');
		await postpone(deps, row, ids, null);
	}
}

function findReading(row: CatchUpRow): Reading | null {
	const { readingUntil, chatsToRead } = row;
	return readingUntil === null ? null : { readingUntil, chatsToRead };
}

// Lists the link's chats whose last message came after the cursor, and keeps them to read, with
// the end of the period: the moment the read starts.
async function startReading(
	deps: CatchUpWorkerDeps,
	row: CatchUpRow,
	access: LinkAccess
): Promise<
	{ readonly ok: true; readonly value: Reading } | { readonly ok: false; readonly call: FailedCall }
> {
	const readingUntil = new Date();
	const listed = await deps.adapter.listChatsSince(access, row.cursor);
	if (!listed.ok) {
		const call = makeFailedCall('listChatsSince', listed);
		countRateLimited(deps.metrics, call);
		return { ok: false, call };
	}
	const chatsToRead = listed.value.map(({ chatId }) => chatId);
	await deps.database.db
		.update(catchUps)
		.set({ readingUntil, chatsToRead })
		.where(eq(catchUps.linkId, row.linkId));
	return { ok: true, value: { readingUntil, chatsToRead } };
}

// Stores the changes of the chat's messages within the period in the inbox, then strikes the chat
// off the read, in one transaction. A chat Teams refuses to list, or that the link no longer sees,
// is struck off without them, and counted; a call that may pass later leaves it to the next
// attempt.
async function readChat(
	deps: CatchUpWorkerDeps,
	reading: ChatReading,
	chatId: string
): Promise<ChatRead> {
	const { linkId, access, period, ids } = reading;
	const listed = await deps.adapter.listMessagesModified(access, chatId, period);
	if (!listed.ok) {
		const call = makeFailedCall('listMessagesModified', listed);
		countRateLimited(deps.metrics, call);
		if (isTemporary(call.failure)) return { kind: 'failed', call };
		deps.metrics.catchUpChatsLeftOut.inc({ failure: call.failure.toLowerCase() });
		deps.logger.error({ ...ids, chatId, failure: call.failure }, 'chat left out of the catch-up');
	}
	const changes = listed.ok ? computeChanges(listed.value, reading.linkedAt) : [];
	const lasts = await deps.database.db.transaction(async (tx) => {
		// The changes' link must last until they are stored; unlink waits meanwhile.
		const [link] = await tx
			.select({ id: links.id })
			.from(links)
			.where(eq(links.id, linkId))
			.for('key share');
		if (link === undefined) return false;
		await saveCaughtUpChanges(tx, linkId, chatId, changes);
		await tx
			.update(catchUps)
			.set({ chatsToRead: sql`array_remove(${catchUps.chatsToRead}, ${chatId})` })
			.where(eq(catchUps.linkId, linkId));
		return true;
	});
	if (!lasts) return { kind: 'ended' };
	if (changes.length > 0) deps.onStored();
	return { kind: 'stored' };
}

// The notifications Graph would have sent of the messages created since the link, in the order of
// the changes: each created, then updated if Teams modified it since. Telling a creation by the
// time of linking rather than by the period's start keeps a message whose creation and change fall
// in two periods; a message created before the link is left out, since no earlier message crosses
// (#38).
function computeChanges(messages: readonly ListedMessage[], linkedAt: Date): TimedChange[] {
	const changes = messages.flatMap(({ id, createdAt, lastModifiedAt }): TimedChange[] => {
		if (createdAt <= linkedAt) return [];
		const created: TimedChange = { event: 'created', messageId: id, at: createdAt };
		if (lastModifiedAt <= createdAt) return [created];
		return [created, { event: 'updated', messageId: id, at: lastModifiedAt }];
	});
	return changes.sort((a, b) => a.at.getTime() - b.at.getTime());
}

// Graph's filter leaves out both ends of a period (port.ts): the next period starts a millisecond
// before this one ended, so that a message modified at that very moment is read once.
async function finishReading(
	deps: CatchUpWorkerDeps,
	linkId: string,
	readingUntil: Date,
	ids: LogIds
): Promise<void> {
	const cursor = new Date(readingUntil.getTime() - 1);
	const moved = await deps.database.db
		.update(catchUps)
		.set({
			cursor,
			readingUntil: null,
			chatsToRead: [],
			nextAttemptAt: null,
			attempts: 0,
			teamsFailedAt: null
		})
		.where(eq(catchUps.linkId, linkId))
		.returning({ linkId: catchUps.linkId });
	// The link ended after its last chat was stored.
	if (moved.length === 0) return;
	deps.metrics.catchUpReads.inc({ reason: RECONCILIATION, outcome: 'read' });
	deps.logger.info({ ...ids, cursor: cursor.toISOString() }, 'catch-up read');
}

async function leaveForNextPass(deps: CatchUpWorkerDeps, linkId: string): Promise<void> {
	await deps.database.db
		.update(catchUps)
		.set({ nextAttemptAt: new Date() })
		.where(eq(catchUps.linkId, linkId));
}

// The read waits as a subscription does, a backoff up to the reconciliation interval past the
// retry bounds (retry.ts): nothing is lost while the cursor stays, and the next attempt reads what
// this one missed.
async function postpone(
	deps: CatchUpWorkerDeps,
	row: CatchUpRow,
	ids: LogIds,
	call: FailedCall | null
): Promise<void> {
	const failure = call === null ? 'error' : `${call.operation} ${call.failure}`;
	const next = computeLinkNextAttempt(
		deps.retries,
		row,
		{ reason: failure, call },
		deps.reconciliationMs
	);
	if (next.isRetried) countRetry(deps.metrics, call);
	const { attempts, delayMs, teamsFailedAt } = next;
	await deps.database.db
		.update(catchUps)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs), teamsFailedAt })
		.where(eq(catchUps.linkId, row.linkId));
	deps.metrics.catchUpReads.inc({ reason: RECONCILIATION, outcome: 'postponed' });
	deps.logger.warn({ ...ids, reason: failure, attempts, delayMs }, 'catch-up postponed');
}
