import { and, eq, lte, sql } from 'drizzle-orm';

import { reportError, type LogIds } from '../../infra/errors.js';
import { withLogContext } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../../infra/worker.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { makeTeamsCorrelationId } from '../bridging/correlation.js';
import { saveMessageMapping, type MappedMessage } from '../bridging/message-map.js';
import type { MessageDirection } from '../bridging/schema.js';
import {
	bridgeNotifiedMessage,
	type Handling,
	type NotificationOutcome,
	type TeamsToMatrixDeps
} from '../bridging/teams-to-matrix.js';
import type { AccessCache } from '../link/access.js';
import { inbox } from './schema.js';

const INBOX_LOCK = 'twake-teams-connect:inbox-worker';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
// The longest a notification that could not be handled waits for its next attempt.
const MAX_BACKOFF_MS = 60_000;
// The outcomes that tell what became of a new Teams message; the others, that it was not one to
// carry.
const MESSAGE_OUTCOMES: ReadonlySet<NotificationOutcome> = new Set([
	'relayed',
	'failed',
	'unsupported'
]);

export interface InboxWorkerDeps extends TeamsToMatrixDeps {
	readonly metrics: Metrics;
	readonly stuckAfterMs: number;
}

interface InboxEntry {
	readonly id: number;
	readonly linkId: string;
	readonly event: string;
	readonly chatId: string | null;
	readonly messageId: string | null;
	readonly attempts: number;
}

// Takes the notifications from the inbox, each chat's in the order they came: the next one of a
// chat waits until the one before is handled, so that its messages show in their Teams order. A
// notification that could not be handled waits for its next attempt, with an exponential backoff,
// and holds back the rest of its chat meanwhile. Nothing reads Teams but a notification.
export function makeInboxWorker(deps: InboxWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: INBOX_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'inbox worker pass failed',
		runPass: async (isStopping) => {
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			const accesses: AccessCache = new Map();
			await updateGauge(deps);
			await handleDueEntries(
				() => fetchDueChatHeads(deps),
				(entry) => handleEntry(deps, entry, accesses),
				isOver
			);
			await updateGauge(deps);
		}
	});
}

// The oldest pending notification of each chat, when its next attempt is due.
async function fetchDueChatHeads(deps: InboxWorkerDeps): Promise<InboxEntry[]> {
	const { db } = deps.database;
	const heads = db
		.selectDistinctOn([inbox.chatId], {
			id: inbox.id,
			linkId: inbox.linkId,
			event: inbox.event,
			chatId: inbox.chatId,
			messageId: inbox.messageId,
			attempts: inbox.attempts,
			nextAttemptAt: inbox.nextAttemptAt
		})
		.from(inbox)
		.where(and(eq(inbox.kind, 'notification'), eq(inbox.state, 'pending')))
		.orderBy(inbox.chatId, inbox.id)
		.as('heads');
	return db
		.select({
			id: heads.id,
			linkId: heads.linkId,
			event: heads.event,
			chatId: heads.chatId,
			messageId: heads.messageId,
			attempts: heads.attempts
		})
		.from(heads)
		.where(lte(heads.nextAttemptAt, sql`now()`))
		.orderBy(heads.id)
		.limit(BATCH_SIZE);
}

async function handleEntry(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	accesses: AccessCache
): Promise<void> {
	const { chatId, messageId } = entry;
	const ids: LogIds = { inboxId: entry.id, linkId: entry.linkId };
	if (chatId === null || messageId === null) {
		// The inbox keeps the resource as Graph sent it, to find out what it names.
		await finish(deps, entry, 'failed', null, { ...ids, reason: 'resource names no chat message' });
		return;
	}
	const correlationId = makeTeamsCorrelationId(chatId, messageId);
	await withLogContext({ correlationId }, async () => {
		try {
			await withChatLock(deps.database, chatId, async () => {
				const handling: Handling = await bridgeNotifiedMessage(
					deps,
					{ linkId: entry.linkId, changeType: entry.event, chatId, messageId },
					accesses
				);
				if (handling.kind === 'postponed') {
					await postpone(deps, entry, handling.reason, { ...ids, ...handling.ids });
				} else {
					await finish(deps, entry, handling.outcome, handling.relayed, {
						...ids,
						...handling.ids
					});
				}
			});
		} catch (error: unknown) {
			reportError(deps.logger, error, ids, 'notification handling failed');
			await postpone(deps, entry, 'error', ids);
		}
	});
}

async function finish(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	outcome: NotificationOutcome,
	relayed: MappedMessage | null,
	ids: LogIds
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		if (relayed !== null) await saveMessageMapping(tx, relayed);
		await tx
			.update(inbox)
			.set({ state: outcome === 'failed' ? 'failed' : 'done' })
			.where(eq(inbox.id, entry.id));
	});
	deps.metrics.notifications.inc({ outcome });
	// An edit or a deletion is no new message.
	if (entry.event === 'created' && MESSAGE_OUTCOMES.has(outcome)) {
		deps.metrics.messages.inc({ direction: 'teams_to_matrix' satisfies MessageDirection, outcome });
	}
	if (outcome === 'failed') {
		deps.logger.error({ ...ids, outcome }, 'notification failed');
	} else {
		deps.logger.info({ ...ids, outcome }, 'notification handled');
	}
}

async function postpone(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	reason: string,
	ids: LogIds
): Promise<void> {
	const attempts = entry.attempts + 1;
	const delayMs = computeBackoffMs(entry.attempts, MAX_BACKOFF_MS);
	await deps.database.db
		.update(inbox)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(inbox.id, entry.id));
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'notification postponed');
}

// The inbox's depth: notifications and lifecycle events still waiting.
async function updateGauge(deps: InboxWorkerDeps): Promise<void> {
	const [pending] = await deps.database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(inbox)
		.where(eq(inbox.state, 'pending'));
	deps.metrics.inboxPending.set(pending?.count ?? 0);
}
