import { and, isNotNull, lt, ne, notInArray, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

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

// An id outlives its retention by about as long. A retention shorter than that, set for tests, is
// purged within itself.
const MAX_PURGE_INTERVAL_MS = 10 * 60_000;
// The file URL purge, which shares the lock and starts at the same moment, holds it for an instant.
const HELD_LOCK_RETRY_MS = 1_000;
// Nothing reads a finished entry again, nor the ids of a message deleted on both sides, unless its
// writer undoes the deletion: a month lets them do so, and a bridge admin find out what became of an
// entry.
const FINISHED_RETENTION_MS = 30 * 24 * 60 * 60_000;
// The rows a statement erases at most, so that a shorter retention, which makes months of ids due at
// once, erases them in many short transactions, and a pass can stop between two.
const BATCH_SIZE = 1_000;

const IS_SEND_OVER = notInArray(sendQueue.state, ['pending', 'sending']);

export interface MessageIdPurgeDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	// How long the ids of a message are kept, or null for as long as its portal room.
	readonly retentionMs: number | null;
	readonly stuckAfterMs: number;
}

interface Erasure {
	readonly table: PgTable;
	readonly isDue: SQL | undefined;
}

// The columns that name a Teams message in a table that holds some of its ids.
interface MessageColumns {
	readonly teamsChatId: AnyPgColumn;
	readonly teamsMessageId: AnyPgColumn;
}

// Erases what tells who wrote to whom and when, once the bridge has no use for it. The ids of a
// message live as long as its portal room, so that an edit or a deletion made in Teams reaches Twake
// Chat however old the message is, and go with the room, which closes once no link reads the chat
// (#17). Those of a message deleted on both sides go a month after its deletion: its row in the message
// map, those of its images, files and reactions, and the entries of the send queue that concern it. So
// do the finished entries of the inbox and of the homeserver outbox, and the homeserver transactions
// applied, a month after. Where the bridge admin set a retention, every id goes once it is over, from
// the time the bridge handled what it names, and what goes after a month goes sooner if it is shorter.
// An entry still due stays, whatever its age, and a link's inbox entries go with the link. Its pass
// takes the file URL purge's lock, so that the two take turns and the connections the locks hold stay
// at fourteen (architecture.md, Sending).
export function makeMessageIdPurge(deps: MessageIdPurgeDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: PURGE_LOCK,
		pollIntervalMs: Math.min(MAX_PURGE_INTERVAL_MS, deps.retentionMs ?? MAX_PURGE_INTERVAL_MS),
		heldLockRetryMs: HELD_LOCK_RETRY_MS,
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

function listErasures(retentionMs: number | null): Erasure[] {
	const now = Date.now();
	const finishedMs = Math.min(FINISHED_RETENTION_MS, retentionMs ?? FINISHED_RETENTION_MS);
	const finishedBefore = new Date(now - finishedMs);
	return [
		...listFinishedErasures(finishedBefore),
		...listDeletedErasures(finishedBefore),
		...(retentionMs === null ? [] : listCarriedErasures(new Date(now - retentionMs)))
	];
}

function listFinishedErasures(finishedBefore: Date): Erasure[] {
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
		}
	];
}

// The messages whose events the bridge redacted, as Teams no longer shows them. The message map tells
// which they are: its rows go last. The send queue holds a message by its own event, and what was done
// to it by the event it concerns, an image's or a file's included.
function listDeletedErasures(deletedBefore: Date): Erasure[] {
	const isDeleted = lt(messageMappings.redactedAt, deletedBefore);
	const deleted = sql`(select ${messageMappings.teamsChatId}, ${messageMappings.teamsMessageId} from ${messageMappings} where ${isDeleted})`;
	const isOfDeleted = ({ teamsChatId, teamsMessageId }: MessageColumns): SQL =>
		sql`(${teamsChatId}, ${teamsMessageId}) in ${deleted}`;
	const images = and(isNotNull(relayedImages.eventId), isOfDeleted(relayedImages));
	const events = sql`(select ${messageMappings.eventId} from ${messageMappings} where ${isDeleted} union all select ${relayedImages.eventId} from ${relayedImages} where ${images})`;
	return [
		{ table: sendQueue, isDue: and(IS_SEND_OVER, sql`${sendQueue.eventId} in ${events}`) },
		{ table: sendQueue, isDue: and(IS_SEND_OVER, sql`${sendQueue.annotatedEventId} in ${events}`) },
		{ table: relayedImages, isDue: isOfDeleted(relayedImages) },
		{ table: relayedReactions, isDue: isOfDeleted(relayedReactions) },
		{ table: sentReactions, isDue: isOfDeleted(sentReactions) },
		{ table: messageMappings, isDue: isDeleted }
	];
}

function listCarriedErasures(carriedBefore: Date): Erasure[] {
	return [
		{ table: sendQueue, isDue: and(IS_SEND_OVER, lt(sendQueue.queuedAt, carriedBefore)) },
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
