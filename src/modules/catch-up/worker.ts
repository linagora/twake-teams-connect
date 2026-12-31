import { and, asc, eq, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import { fetchDatabaseNow, type DatabaseTransaction } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { ChatActivity, LinkAccess, Period } from '../../product/port.js';
import {
	computeLinkNextAttempt,
	countRateLimited,
	countRetry,
	isTemporary,
	makeFailedCall,
	type FailedCall
} from '../bridging/retry.js';
import { HISTORY_PERIOD_MS } from '../bridging/portal-room.js';
import { saveRecentChat } from '../inbox/caught-up.js';
import { refreshLinkAccess } from '../link/access.js';
import { links } from '../link/schema.js';
import { findRequest, isAnsweredBy } from './catch-ups.js';
import { computeNextStart, keepLink, saveChanges } from './changes.js';
import { findRoomsToRead, makeRoomChangesReader, type RoomChangesDeps } from './room-changes.js';
import { catchUps, type CatchUpReason } from './schema.js';

const CATCH_UP_LOCK = 'twake-teams-connect:catch-up';
const BATCH_SIZE = 10;
const POLL_INTERVAL_MS = 1_000;
const RECONCILIATION: CatchUpReason = 'reconciliation';
const LINKING: CatchUpReason = 'linking';
// Graph lists a link's chats by their last message, newest first: every one comes after this date.
const EVERY_CHAT = new Date(0);

// What a read stored waits in the inbox, which onStored wakes.
export interface CatchUpWorkerDeps extends RoomChangesDeps {
	readonly retries: RetrySettings;
	readonly reconciliationMs: number;
	readonly stuckAfterMs: number;
}

type CatchUpRow = typeof catchUps.$inferSelect;

interface DueCatchUp {
	readonly catchUp: CatchUpRow;
	readonly linkedAt: Date;
}

// The end of a read's period, the chats it has yet to read, and why it reads.
interface Reading {
	readonly readingUntil: Date;
	readonly chatsToRead: readonly string[];
	readonly reason: CatchUpReason;
}

interface ChatReading {
	readonly linkId: string;
	readonly linkedAt: Date;
	readonly access: LinkAccess;
	readonly period: Period;
	// Whether the read asks for the portal room of each chat it reads, as a new link's does (#38).
	readonly opensRooms: boolean;
	readonly ids: LogIds;
}

// A chat's read stored its changes, or struck the chat off when Teams refused it; the link ended
// meanwhile; or a call that may pass later failed, and the read waits for its next attempt.
type ChatRead =
	| { readonly kind: 'stored' }
	| { readonly kind: 'ended' }
	| { readonly kind: 'failed'; readonly call: FailedCall };

// Teams has no missed event (ADR 0005): the reconciliation reads each link's chats once a day, and
// a request reads them at once when Graph may have notified nothing for a while (catch-ups.ts). A
// read lists the chats whose last message came after the cursor, and their messages modified
// since, within a period that ends when the read starts. What it reads goes to the inbox as
// notifications would have, and the inbox worker relays it once: the message map tells a message
// it carried already. The portal rooms that a reconciliation leaves to read (room-changes.ts) come
// after every catch-up that is due, one link at a time, so that a new link waits for one other at most.
export function makeCatchUpWorker(deps: CatchUpWorkerDeps): Worker {
	const readRoomsOfOneLink = makeRoomChangesReader(deps);
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CATCH_UP_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'catch-up pass failed',
		runPass: async (isStopping) => {
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			while (!isOver()) {
				await handleDueEntries(
					() => fetchDueCatchUps(deps),
					(due) => catchUp(deps, due, isOver),
					isOver
				);
				if (isOver() || !(await readRoomsOfOneLink(isOver))) return;
			}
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
			and(
				or(
					lte(catchUps.nextAttemptAt, now),
					and(
						isNull(catchUps.nextAttemptAt),
						// A read that a stop of the bridge interrupted goes on.
						or(isNotNull(catchUps.readingUntil), lte(catchUps.reconciledAt, reconciledBefore))
					)
				),
				// A broken link keeps its cursor until its relink asks for the read.
				isNull(links.brokenAt)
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
	let reason = computeReason(row);
	try {
		const fresh = await refreshLinkAccess(deps, row.linkId, ids);
		// An ended link took its catch-up with it.
		if (fresh.kind === 'ended') return;
		if (fresh.kind === 'failed') {
			await postpone(deps, row, reason, makeFailedCall('refreshAccess', fresh));
			return;
		}
		const resumed = findReading(row);
		const started =
			resumed === null
				? await startReading(deps, row, fresh.access, reason)
				: { ok: true as const, value: resumed };
		if (!started.ok) {
			await postpone(deps, row, reason, started.call);
			return;
		}
		const { readingUntil, chatsToRead } = started.value;
		reason = started.value.reason;
		const period: Period = { after: row.cursor, before: readingUntil };
		const reading: ChatReading = {
			linkId: row.linkId,
			linkedAt,
			access: fresh.access,
			period,
			opensRooms: reason === LINKING,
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
				await postpone(deps, row, reason, read.call);
				return;
			}
		}
		await finishReading(deps, row.linkId, started.value, ids);
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'catch-up failed');
		await postpone(deps, row, reason, null);
	}
}

function findReading(row: CatchUpRow): Reading | null {
	const { readingUntil, chatsToRead } = row;
	if (readingUntil === null) return null;
	return { readingUntil, chatsToRead, reason: row.readingReason ?? RECONCILIATION };
}

// The reason of the read in progress, or of the next one.
function computeReason(row: CatchUpRow): CatchUpReason {
	return row.readingReason ?? findRequest(row)?.reason ?? RECONCILIATION;
}

// The catch-up under the lock of its row, which a request waits for, or null once the link ended.
async function lockCatchUp(tx: DatabaseTransaction, linkId: string): Promise<CatchUpRow | null> {
	const [locked] = await tx
		.select()
		.from(catchUps)
		.where(eq(catchUps.linkId, linkId))
		.for('update');
	return locked ?? null;
}

// Lists the link's chats whose last message came after the cursor, and keeps them to read, with
// the end of the period, the moment the read starts by the database's clock, and its reason: the
// request the read answers, or the reconciliation. A new link's read lists, in the same call, the
// chats whose last message came in the thirty days before the link, whose portal rooms it opens
// (#38): one whose last message came before the cursor has no change to read, and gets its room's
// opening at once, in the transaction that starts the read. The reconciliation lists every chat of the
// link, and leaves their portal rooms to read.
async function startReading(
	deps: CatchUpWorkerDeps,
	row: CatchUpRow,
	access: LinkAccess,
	expected: CatchUpReason
): Promise<
	{ readonly ok: true; readonly value: Reading } | { readonly ok: false; readonly call: FailedCall }
> {
	const readingUntil = await fetchDatabaseNow(deps.database);
	const historyStart = new Date(row.cursor.getTime() - HISTORY_PERIOD_MS);
	const listed = await deps.adapter.listChatsSince(
		access,
		computeListedSince(expected, row.cursor, historyStart)
	);
	if (!listed.ok) {
		const call = makeFailedCall('listChatsSince', listed);
		countRateLimited(deps.metrics, call);
		return { ok: false, call };
	}
	const isActiveSince = ({ lastMessageAt }: ChatActivity, date: Date): boolean =>
		lastMessageAt !== null && lastMessageAt > date;
	const isChanged = (chat: ChatActivity): boolean => isActiveSince(chat, row.cursor);
	const chatsToRead = listed.value.filter(isChanged).map(({ chatId }) => chatId);
	const quietChats = listed.value
		.filter((chat) => !isChanged(chat) && isActiveSince(chat, historyStart))
		.map(({ chatId }) => chatId);
	const reason = await deps.database.db.transaction(async (tx) => {
		const locked = await lockCatchUp(tx, row.linkId);
		const request = locked === null ? null : findRequest(locked);
		const readingReason =
			request !== null && isAnsweredBy(request, readingUntil) ? request.reason : RECONCILIATION;
		if (locked !== null && readingReason === LINKING) {
			for (const chatId of quietChats) await saveRecentChat(tx, row.linkId, chatId);
		}
		const reconciliation =
			readingReason === RECONCILIATION
				? {
						reconciledAt: readingUntil,
						roomsToRead: await findRoomsToRead(
							tx,
							listed.value.map(({ chatId }) => chatId),
							row.reconciledAt
						)
					}
				: {};
		await tx
			.update(catchUps)
			.set({ readingUntil, chatsToRead, readingReason, ...reconciliation })
			.where(eq(catchUps.linkId, row.linkId));
		return readingReason;
	});
	if (reason === LINKING && quietChats.length > 0) deps.onStored();
	return { ok: true, value: { readingUntil, chatsToRead, reason } };
}

// How far back a read lists the link's chats, by their last message: the history's start for a new
// link, every chat for the reconciliation, which also reads the portal rooms of the others, and the
// cursor for the rest.
function computeListedSince(reason: CatchUpReason, cursor: Date, historyStart: Date): Date {
	switch (reason) {
		case 'linking':
			return historyStart;
		case 'reconciliation':
			return EVERY_CHAT;
		case 'resubscription':
		case 'restart':
			return cursor;
	}
}

// Stores the changes of the chat's messages within the period in the inbox, then strikes the chat
// off the read, in one transaction. A chat Teams refuses to list, or that the link no longer sees,
// is struck off without them, and counted; a call that may pass later leaves it to the next
// attempt, as does one whose access token Microsoft refused, which broke the link: the read goes
// on once its user relinked it.
async function readChat(
	deps: CatchUpWorkerDeps,
	reading: ChatReading,
	chatId: string
): Promise<ChatRead> {
	const { linkId, linkedAt, access, period, ids } = reading;
	const listed = await deps.adapter.listMessagesModified(access, chatId, period);
	if (!listed.ok) {
		const call = makeFailedCall('listMessagesModified', listed);
		countRateLimited(deps.metrics, call);
		if (isTemporary(call.failure) || call.failure === 'SIGN_IN_REQUIRED') {
			return { kind: 'failed', call };
		}
		deps.metrics.catchUpChatsLeftOut.inc({ failure: call.failure.toLowerCase() });
		deps.logger.error({ ...ids, failure: call.failure }, 'chat left out of the catch-up');
	}
	const changes = await deps.database.db.transaction(async (tx) => {
		if (!(await keepLink(tx, linkId))) return null;
		// The room opens with the chat's history before the messages that came since the link.
		if (reading.opensRooms) await saveRecentChat(tx, linkId, chatId);
		const saved = listed.ok
			? await saveChanges(tx, { linkId, linkedAt, chatId, period, messages: listed.value })
			: 0;
		await tx
			.update(catchUps)
			.set({ chatsToRead: sql`array_remove(${catchUps.chatsToRead}, ${chatId})` })
			.where(eq(catchUps.linkId, linkId));
		return saved;
	});
	if (changes === null) return { kind: 'ended' };
	if (changes > 0 || reading.opensRooms) deps.onStored();
	return { kind: 'stored' };
}

// The cursor moves to where the next period starts. A request that came after the read started asks
// for the next read at once.
async function finishReading(
	deps: CatchUpWorkerDeps,
	linkId: string,
	{ readingUntil, reason }: Reading,
	ids: LogIds
): Promise<void> {
	const cursor = computeNextStart(readingUntil);
	const lasts = await deps.database.db.transaction(async (tx) => {
		const locked = await lockCatchUp(tx, linkId);
		// The link ended after its last chat was stored.
		if (locked === null) return false;
		const request = findRequest(locked);
		const pending = request !== null && !isAnsweredBy(request, readingUntil) ? request : null;
		await tx
			.update(catchUps)
			.set({
				cursor,
				readingUntil: null,
				chatsToRead: [],
				readingReason: null,
				requestReason: pending?.reason ?? null,
				requestedAt: pending?.requestedAt ?? null,
				nextAttemptAt: pending === null ? null : new Date(),
				attempts: 0,
				teamsFailedAt: null
			})
			.where(eq(catchUps.linkId, linkId));
		return true;
	});
	if (!lasts) return;
	deps.metrics.catchUpReads.inc({ reason, outcome: 'read' });
	deps.logger.info({ ...ids, reason, cursor: cursor.toISOString() }, 'catch-up read');
}

async function leaveForNextPass(deps: CatchUpWorkerDeps, linkId: string): Promise<void> {
	await deps.database.db
		.update(catchUps)
		.set({ nextAttemptAt: new Date() })
		.where(eq(catchUps.linkId, linkId));
}

// The read waits as a subscription does, a backoff up to the reconciliation interval past the
// retry bounds (retry.ts): nothing is lost while the cursor stays, and the next attempt reads what
// this one missed. A request made since the pass took the catch-up keeps its read at once.
async function postpone(
	deps: CatchUpWorkerDeps,
	row: CatchUpRow,
	reason: CatchUpReason,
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
	const { attempts, teamsFailedAt } = next;
	const delayMs = await deps.database.db.transaction(async (tx) => {
		const locked = await lockCatchUp(tx, row.linkId);
		if (locked === null) return null;
		const isRequestedMeanwhile =
			locked.requestedAt !== null && locked.requestedAt.getTime() !== row.requestedAt?.getTime();
		const waitMs = isRequestedMeanwhile ? 0 : next.delayMs;
		await tx
			.update(catchUps)
			.set({ attempts, nextAttemptAt: new Date(Date.now() + waitMs), teamsFailedAt })
			.where(eq(catchUps.linkId, row.linkId));
		return waitMs;
	});
	if (delayMs === null) return;
	deps.metrics.catchUpReads.inc({ reason, outcome: 'postponed' });
	deps.logger.warn(
		{ linkId: row.linkId, reason, failure, attempts, delayMs },
		'catch-up postponed'
	);
}
