import { eq, lte, sql } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../../infra/worker.js';
import { botDirectChatChecks, botDirectChats } from './schema.js';

const CHECK_LOCK = 'twake-teams-connect:bot-direct-chat-checks';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 30_000;
const CHECKED = 'bridge bot direct chat checked';

export interface DirectChatCheckDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly logger: Logger;
	readonly stuckAfterMs: number;
	// The homeserver outbox's retry time, during which it tries again to join the bot to the chat.
	readonly retryMs: number;
	readonly onNoticeQueued: () => void;
}

type DirectChatCheck = typeof botDirectChatChecks.$inferSelect;

// Reads whether each direct chat the bridge bot is in is end-to-end encrypted, which leaves the bot
// unable to read the user's messages there, and opens an unencrypted direct chat with the user of
// an encrypted one, which becomes their direct chat with the bot (#271). A failure between the
// room's creation and its record, a crash, a database error or an answer the bridge did not read,
// makes the next attempt create another room, as for a portal room.
export function makeDirectChatCheckWorker(deps: DirectChatCheckDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CHECK_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'bridge bot direct chat check pass failed',
		runPass: async (isStopping) => {
			await handleDueEntries(
				() => fetchDueChecks(deps.database),
				(check) => handleCheck(deps, check),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

async function fetchDueChecks(database: DatabaseHandle): Promise<DirectChatCheck[]> {
	return database.db
		.select()
		.from(botDirectChatChecks)
		.where(lte(botDirectChatChecks.nextAttemptAt, sql`now()`))
		.orderBy(botDirectChatChecks.requestedAt)
		.limit(BATCH_SIZE);
}

async function handleCheck(deps: DirectChatCheckDeps, check: DirectChatCheck): Promise<void> {
	const ids: LogIds = { roomId: check.roomId };
	try {
		const encrypted = await deps.gateway.isRoomEncrypted(null, check.roomId);
		if (!encrypted.ok) {
			await postpone(deps, check, encrypted.failure);
			return;
		}
		if (!encrypted.value) {
			await deleteCheck(deps.database, check.roomId);
			deps.logger.info({ ...ids, encrypted: false }, CHECKED);
			return;
		}
		const opened = await deps.gateway.createBotDirectChat(check.userId);
		if (!opened.ok) {
			await postpone(deps, check, opened.failure);
			return;
		}
		const openedRoomId = opened.value;
		await deps.database.db.transaction(async (tx) => {
			await tx
				.insert(botDirectChats)
				.values({ roomId: openedRoomId, userId: check.userId })
				.onConflictDoNothing();
			await enqueueHomeserverAction(tx, {
				kind: 'notice',
				roomId: openedRoomId,
				notice: { kind: 'unencryptedDirectChat' },
				audience: { kind: 'person', matrixUserId: check.userId }
			});
			await tx.delete(botDirectChatChecks).where(eq(botDirectChatChecks.roomId, check.roomId));
		});
		deps.onNoticeQueued();
		deps.logger.info({ ...ids, encrypted: true, openedRoomId }, CHECKED);
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'bridge bot direct chat check failed');
		await postpone(deps, check, null);
	}
}

// Tries the check again after a pause that doubles from one second up to 30, as a read waits for
// the bot's join, until the homeserver outbox's retry time since its request, then gives it up.
async function postpone(
	deps: DirectChatCheckDeps,
	check: DirectChatCheck,
	failure: HomeserverFailure | null
): Promise<void> {
	const ids: LogIds = { roomId: check.roomId };
	const failureIds = failure === null ? ids : makeFailureIds(failure, ids);
	if (Date.now() - check.requestedAt.getTime() >= deps.retryMs) {
		await deleteCheck(deps.database, check.roomId);
		deps.logger.warn(failureIds, 'bridge bot direct chat check given up');
		return;
	}
	const attempts = check.attempts + 1;
	const delayMs = computeBackoffMs(check.attempts, MAX_BACKOFF_MS);
	await deps.database.db
		.update(botDirectChatChecks)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(botDirectChatChecks.roomId, check.roomId));
	deps.logger.info({ ...failureIds, attempts, delayMs }, 'bridge bot direct chat check postponed');
}

async function deleteCheck(database: DatabaseHandle, roomId: string): Promise<void> {
	await database.db.delete(botDirectChatChecks).where(eq(botDirectChatChecks.roomId, roomId));
}
