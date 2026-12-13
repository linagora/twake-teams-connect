import { and, eq, isNull, lte, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { withLogContext } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { makeTeamsCorrelationId } from '../bridging/correlation.js';
import {
	replaceRedactedMapping,
	saveHandledImages,
	saveMessageMapping
} from '../bridging/message-map.js';
import { NO_REACTION_CHANGES, saveReactionChanges } from '../bridging/reactions.js';
import {
	computeNextAttempt,
	computeUnboundedDelayMs,
	countRetry,
	isBounded,
	type NextAttempt,
	type TemporaryFailure
} from '../bridging/retry.js';
import type { MessageDirection } from '../bridging/schema.js';
import {
	bridgeNotifiedMessage,
	type Handling,
	type NotificationOutcome,
	type TeamsToMatrixDeps
} from '../bridging/teams-to-matrix.js';
import type { AccessCache } from '../link/access.js';
import { links } from '../link/schema.js';
import { inbox } from './schema.js';

const INBOX_LOCK = 'twake-teams-connect:inbox-worker';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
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
	readonly retries: RetrySettings;
}

// A notification, or a change a catch-up read, which comes without a subscription.
interface InboxEntry {
	readonly id: number;
	readonly linkId: string;
	readonly subscriptionId: string | null;
	readonly event: string;
	readonly chatId: string | null;
	readonly messageId: string | null;
	readonly attempts: number;
	readonly teamsFailedAt: Date | null;
	readonly receivedAt: Date;
}

// Takes the notifications from the inbox, each chat's in the order they came: the next one of a
// chat waits until the one before is handled, so that its messages show in their Teams order. A
// notification that could not be handled waits for its next attempt, and holds back the rest of
// its chat meanwhile. Teams is read for a notification only, or for a change a catch-up stored as
// one.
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

// The oldest pending notification of each chat, when its next attempt is due. A broken link's
// notifications wait for its relink, without holding back another link's of the same chat.
async function fetchDueChatHeads(deps: InboxWorkerDeps): Promise<InboxEntry[]> {
	const { db } = deps.database;
	const heads = db
		.selectDistinctOn([inbox.chatId], {
			id: inbox.id,
			linkId: inbox.linkId,
			subscriptionId: inbox.subscriptionId,
			event: inbox.event,
			chatId: inbox.chatId,
			messageId: inbox.messageId,
			attempts: inbox.attempts,
			teamsFailedAt: inbox.teamsFailedAt,
			receivedAt: inbox.receivedAt,
			nextAttemptAt: inbox.nextAttemptAt
		})
		.from(inbox)
		.innerJoin(links, eq(links.id, inbox.linkId))
		.where(and(eq(inbox.kind, 'notification'), eq(inbox.state, 'pending'), isNull(links.brokenAt)))
		.orderBy(inbox.chatId, inbox.id)
		.as('heads');
	return db
		.select({
			id: heads.id,
			linkId: heads.linkId,
			subscriptionId: heads.subscriptionId,
			event: heads.event,
			chatId: heads.chatId,
			messageId: heads.messageId,
			attempts: heads.attempts,
			teamsFailedAt: heads.teamsFailedAt,
			receivedAt: heads.receivedAt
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
		await finish(deps, entry, FAILED, { ...ids, reason: 'resource names no chat message' });
		return;
	}
	const correlationId = makeTeamsCorrelationId(chatId, messageId);
	await withLogContext({ correlationId }, async () => {
		try {
			await withChatLock(deps.database, chatId, async () => {
				const handling: Handling = await bridgeNotifiedMessage(
					deps,
					{
						linkId: entry.linkId,
						changeType: entry.event,
						chatId,
						messageId,
						receivedAt: entry.receivedAt
					},
					accesses,
					(cause) => computeEntryNextAttempt(deps, entry, cause).delayMs !== null
				);
				switch (handling.kind) {
					case 'postponed':
						await postpone(deps, entry, handling.cause, { ...ids, ...handling.ids });
						return;
					case 'waiting':
						// The link is broken: the inbox passes its notifications over until the relink.
						deps.logger.info({ ...ids, ...handling.ids }, 'notification waits for a relink');
						return;
					case 'handled':
						await finish(deps, entry, handling, { ...ids, ...handling.ids });
				}
			});
		} catch (error: unknown) {
			reportError(deps.logger, error, ids, 'notification handling failed');
			await postpone(deps, entry, { reason: 'error', call: null }, ids);
		}
	});
}

// What a notification ends with: its outcome, the message it relayed, the images it handled, and
// the reactions it showed or took back.
type Ending = Pick<
	Extract<Handling, { kind: 'handled' }>,
	'outcome' | 'relayed' | 'images' | 'reactions'
>;

const FAILED: Ending = {
	outcome: 'failed',
	relayed: null,
	images: [],
	reactions: NO_REACTION_CHANGES
};

async function finish(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	{ outcome, relayed, images, reactions }: Ending,
	ids: LogIds
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		if (relayed !== null) {
			await replaceRedactedMapping(tx, relayed);
			await saveMessageMapping(tx, relayed);
		}
		await saveHandledImages(tx, images);
		await saveReactionChanges(tx, reactions);
		await tx
			.update(inbox)
			.set({ state: outcome === 'failed' ? 'failed' : 'done' })
			.where(eq(inbox.id, entry.id));
	});
	// What a catch-up read counts apart from what Graph sent.
	const counted =
		entry.subscriptionId === null ? deps.metrics.caughtUpChanges : deps.metrics.notifications;
	counted.inc({ outcome });
	// A message counts as created, and again when an update first relays it: one that came empty,
	// then filled with an image, counts unsupported, then relayed. An edit or a deletion is no new
	// message.
	if ((entry.event === 'created' || relayed !== null) && MESSAGE_OUTCOMES.has(outcome)) {
		deps.metrics.messages.inc({ direction: 'teams_to_matrix' satisfies MessageDirection, outcome });
	}
	if (outcome === 'failed') {
		deps.logger.error({ ...ids, outcome }, 'notification failed');
	} else {
		deps.logger.info({ ...ids, outcome }, 'notification handled');
	}
}

// A call to Teams that may pass later goes again within the retry bounds, counted from its first
// failure, past which the notification ends failed, logged with its ids and counted, for a later
// catch-up to read its message again (#8, #9); a media upload the homeserver answered with a server
// error counts toward the same bounds, past which its message crosses without it (#102). A
// homeserver that does not answer, or an error of the bridge's, has no bound: a homeserver's
// restart must not lose the messages that wait on it.
async function postpone(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	cause: TemporaryFailure,
	ids: LogIds
): Promise<void> {
	const { reason, call } = cause;
	const { attempts, delayMs, teamsFailedAt } = computeEntryNextAttempt(deps, entry, cause);
	if (delayMs === null) {
		await finish(deps, entry, FAILED, { ...ids, reason, attempts });
		return;
	}
	await deps.database.db
		.update(inbox)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs), teamsFailedAt })
		.where(eq(inbox.id, entry.id));
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'notification postponed');
}

// The entry's next attempt after the failure, with the start of its bounds, which the first bounded
// failure opens, a call to Teams or an upload the homeserver answered with a server error, and a
// failure without a bound leaves as it is; without one, no bound.
function computeEntryNextAttempt(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	cause: TemporaryFailure
): NextAttempt & { readonly teamsFailedAt: Date | null } {
	const teamsFailedAt = isBounded(cause)
		? (entry.teamsFailedAt ?? new Date())
		: entry.teamsFailedAt;
	const next =
		teamsFailedAt === null
			? { attempts: entry.attempts + 1, delayMs: computeUnboundedDelayMs(entry.attempts) }
			: computeNextAttempt(deps.retries, entry.attempts, teamsFailedAt, cause);
	return { ...next, teamsFailedAt };
}

// The inbox's depth: notifications and lifecycle events still waiting.
async function updateGauge(deps: InboxWorkerDeps): Promise<void> {
	const [pending] = await deps.database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(inbox)
		.where(eq(inbox.state, 'pending'));
	deps.metrics.inboxPending.set(pending?.count ?? 0);
}
