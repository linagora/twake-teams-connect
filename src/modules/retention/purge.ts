import { and, lt, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';

import { homeserverOutbox, homeserverTransactions } from '../../homeserver/schema.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import {
	messageMappings,
	relayedImages,
	relayedReactions,
	sentReactions
} from '../bridging/schema.js';
import { PURGE_LOCK } from '../file-urls/purge.js';
import { inbox } from '../inbox/schema.js';
import { sendQueue } from '../send-queue/schema.js';

// An id outlives its retention by about as long, or twice that when the file URL purge holds the
// lock at that moment. A retention shorter than that, set for tests, is purged within itself.
const MAX_PURGE_INTERVAL_MS = 10 * 60_000;
// Nothing reads a finished entry again: a month lets a bridge admin find out what became of one.
const FINISHED_RETENTION_MS = 30 * 24 * 60 * 60_000;
// The rows a statement erases at most, so that a shorter retention, which makes months of ids due at
// once, erases them in many short transactions, and a pass can stop between two.
const BATCH_SIZE = 1_000;

export interface MessageIdPurgeDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly retentionMs: number;
	readonly stuckAfterMs: number;
}

interface Erasure {
	readonly table: PgTable;
	readonly isDue: SQL | undefined;
}

// Erases what tells who wrote to whom and when, once the bridge has no use for it: the message map,
// the images, the files and the reactions of the messages, and the entries of the send queue, once the
// retention is over, each from the time the bridge handled what it names; the finished entries of the
// inbox and of the homeserver outbox, and the homeserver transactions applied, a month after, or once
// a shorter retention is over. An entry still due stays, whatever its age. The ids of a chat go sooner
// with its portal room, which closes once no link reads the chat (#17), and a link's inbox entries
// with the link. Its pass takes the file URL purge's lock, so that the two take turns and the
// connections the locks hold stay at fourteen (architecture.md, Sending).
export function makeMessageIdPurge(deps: MessageIdPurgeDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(MAX_PURGE_INTERVAL_MS, deps.retentionMs),
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'message id purge failed',
		runPass: async (isStopping) => {
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			let count = 0;
			for (const erasure of listErasures(deps.retentionMs)) {
				count += await erase(deps.database, erasure, isOver);
			}
			if (count > 0) deps.logger.info({ count }, 'message ids erased');
		}
	});
}

function listErasures(retentionMs: number): Erasure[] {
	const now = Date.now();
	const carriedBefore = new Date(now - retentionMs);
	const finishedBefore = new Date(now - Math.min(FINISHED_RETENTION_MS, retentionMs));
	return [
		{
			table: homeserverTransactions,
			isDue: lt(homeserverTransactions.appliedAt, finishedBefore)
		},
		{
			table: homeserverOutbox,
			isDue: and(
				ne(homeserverOutbox.state, 'pending'),
				lt(homeserverOutbox.finishedAt, finishedBefore)
			)
		},
		{
			table: inbox,
			isDue: and(ne(inbox.state, 'pending'), lt(inbox.receivedAt, finishedBefore))
		},
		{
			table: sendQueue,
			isDue: and(
				notInArray(sendQueue.state, ['pending', 'sending']),
				lt(sendQueue.queuedAt, carriedBefore)
			)
		},
		{ table: messageMappings, isDue: lt(messageMappings.relayedAt, carriedBefore) },
		{ table: relayedImages, isDue: lt(relayedImages.handledAt, carriedBefore) },
		{ table: relayedReactions, isDue: lt(relayedReactions.relayedAt, carriedBefore) },
		{ table: sentReactions, isDue: lt(sentReactions.sentAt, carriedBefore) }
	];
}

// A row's place in its table (ctid) names it whatever the table's key. A row that another transaction
// holds, as one that a closing room takes with it, stays for the next pass: the purge waits for none.
async function erase(
	{ db }: DatabaseHandle,
	{ table, isDue }: Erasure,
	isOver: () => boolean
): Promise<number> {
	let total = 0;
	while (!isOver()) {
		const due = sql`select ctid from ${table} where ${isDue} limit ${BATCH_SIZE} for update skip locked`;
		const { count } = await db.execute(sql`delete from ${table} where ctid = any(array(${due}))`);
		total += count;
		if (count < BATCH_SIZE) break;
	}
	return total;
}
