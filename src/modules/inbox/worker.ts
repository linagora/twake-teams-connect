import { and, eq, isNull, lte, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { withLogContext } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { makeTeamsCorrelationId } from '../bridging/correlation.js';
import { observeCrossing } from '../bridging/crossing.js';
import { NO_REACTION_CHANGES } from '../bridging/reactions.js';
import {
	computeNextAttempt,
	computeUnboundedDelayMs,
	countRetry,
	isBounded,
	type MayWait,
	type NextAttempt,
	type TemporaryFailure
} from '../bridging/retry.js';
import type { MessageDirection } from '../bridging/schema.js';
import {
	bridgeNotifiedMessage,
	openRecentChat,
	saveHandling,
	type Handling,
	type NotificationOutcome,
	type TeamsToMatrixDeps
} from '../bridging/teams-to-matrix.js';
import type { AccessCache } from '../link/access.js';
import { links } from '../link/schema.js';
import { enqueueReviewOfRefusedRead } from '../room-reviews/queue.js';
import { inbox, RECENT_CHAT_EVENT } from './schema.js';

const INBOX_LOCK = 'twake-teams-connect:inbox-worker';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
const FROM_TEAMS: MessageDirection = 'teams_to_matrix';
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

// What an entry asks for: the handling of a notified message, or the portal room of a chat a new
// link's read found recent (#38).
type EntryTarget =
	| { readonly kind: 'message'; readonly chatId: string; readonly messageId: string }
	| { readonly kind: 'recent_chat'; readonly chatId: string };

function findEntryTarget({ event, chatId, messageId }: InboxEntry): EntryTarget | null {
	if (chatId === null) return null;
	if (event === RECENT_CHAT_EVENT) return { kind: 'recent_chat', chatId };
	return messageId === null ? null : { kind: 'message', chatId, messageId };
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
	readonly interruptedRuns: number;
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
			interruptedRuns: inbox.interruptedRuns,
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
			interruptedRuns: heads.interruptedRuns,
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
	const ids: LogIds = { inboxId: entry.id, linkId: entry.linkId };
	const target = findEntryTarget(entry);
	if (target === null) {
		// The inbox keeps the resource as Graph sent it, to find out what it names.
		await finish(deps, entry, FAILED, { ...ids, reason: 'resource names no chat message' });
		return;
	}
	const { chatId } = target;
	// A recent chat's correlation id stands for the opening of its room.
	const correlationId = makeTeamsCorrelationId(
		chatId,
		target.kind === 'message' ? target.messageId : RECENT_CHAT_EVENT
	);
	const mayWait: MayWait = (cause) => computeEntryNextAttempt(deps, entry, cause).delayMs !== null;
	await withLogContext({ correlationId }, async () => {
		// A run that ends with the process leaves no failure for postpone to count, so each run is counted
		// before its work. An entry whose runs ended so as often as the retry bounds allow attempts ends
		// failed without another, as one past those bounds does.
		if (entry.interruptedRuns >= deps.retries.maxAttempts) {
			await finish(deps, entry, FAILED, {
				...ids,
				...(target.kind === 'message' ? { messageId: target.messageId } : {}),
				reason: 'handling ended the process',
				attempts: entry.interruptedRuns
			});
			return;
		}
		try {
			await withChatLock(deps.database, chatId, async () => {
				await countRun(deps, entry);
				// An entry works for as long as a pass takes entries, halfway to being stuck, whatever its
				// number of images and files. A stop of the bridge does not cut it short: the images it
				// left unread would never be read.
				const isOutOfTime = makePassDeadline(deps.stuckAfterMs, () => false);
				const { linkId, receivedAt } = entry;
				const handling: Handling =
					target.kind === 'recent_chat'
						? await openRecentChat(
								deps,
								{ linkId, chatId, receivedAt },
								accesses,
								mayWait,
								isOutOfTime
							)
						: await bridgeNotifiedMessage(
								deps,
								{
									linkId,
									changeType: entry.event,
									chatId,
									messageId: target.messageId,
									receivedAt
								},
								accesses,
								mayWait,
								isOutOfTime
							);
				switch (handling.kind) {
					case 'postponed':
						await postpone(deps, entry, handling.cause, { ...ids, ...handling.ids });
						return;
					case 'waiting':
						// The link is broken: the inbox passes its notifications over until the relink.
						await clearRuns(deps, entry);
						deps.logger.info({ ...ids, ...handling.ids }, 'notification waits for a relink');
						return;
					case 'handled':
						await finish(
							deps,
							entry,
							handling,
							{ ...ids, ...handling.ids },
							handling.outcome === 'refused' ? chatId : null
						);
				}
			});
		} catch (error: unknown) {
			reportError(deps.logger, error, ids, 'notification handling failed');
			await postpone(deps, entry, { reason: 'error', call: null }, ids);
		}
	});
}

// Counts the run before its work starts: a run that ends with the process records nothing, and the
// next start reads the count.
async function countRun(deps: InboxWorkerDeps, entry: InboxEntry): Promise<void> {
	await deps.database.db
		.update(inbox)
		.set({ interruptedRuns: sql`${inbox.interruptedRuns} + 1` })
		.where(eq(inbox.id, entry.id));
}

// A run that returned is no run that ended with the process: the runs before it are no longer counted.
async function clearRuns(deps: InboxWorkerDeps, entry: InboxEntry): Promise<void> {
	await deps.database.db.update(inbox).set({ interruptedRuns: 0 }).where(eq(inbox.id, entry.id));
}

// What a notification ends with: its outcome, the message it relayed, the images it handled and what
// they copied, and the reactions it showed or took back.
type Ending = Pick<
	Extract<Handling, { kind: 'handled' }>,
	'outcome' | 'relayed' | 'images' | 'copied' | 'reactions'
>;

const FAILED: Ending = {
	outcome: 'failed',
	relayed: null,
	images: [],
	copied: null,
	reactions: NO_REACTION_CHANGES
};

// Ends the entry. When Teams refused the read of its message, which the link may have lost the chat
// by, the review of the chat's portal room is queued in the same transaction, so that a stop of the
// bridge does not lose it (#17).
async function finish(
	deps: InboxWorkerDeps,
	entry: InboxEntry,
	{ outcome, relayed, images, copied, reactions }: Ending,
	ids: LogIds,
	refusedChatId: string | null = null
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		await saveHandling(tx, { relayed, images, copied, reactions });
		if (refusedChatId !== null) {
			await enqueueReviewOfRefusedRead(tx, { linkId: entry.linkId, teamsChatId: refusedChatId });
		}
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
		deps.metrics.messages.inc({ direction: FROM_TEAMS, outcome });
	}
	const postedAt = relayed?.postedAt ?? null;
	if (outcome === 'relayed' && postedAt !== null) {
		observeCrossing(deps.metrics, FROM_TEAMS, postedAt);
	}
	if (outcome === 'failed') {
		deps.logger.error({ ...ids, outcome }, 'notification failed');
	} else {
		deps.logger.info({ ...ids, outcome }, 'notification handled');
	}
}

// A call to Teams that may pass later goes again within the retry bounds, counted from its first
// failure, past which the notification ends failed, logged with its ids and counted, for a later
// catch-up to read its message again (#8, #9), and a recent chat's room for the chat's next message
// to open (#38); a media upload the homeserver answered with a server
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
		.set({
			attempts,
			nextAttemptAt: new Date(Date.now() + delayMs),
			teamsFailedAt,
			interruptedRuns: 0
		})
		.where(eq(inbox.id, entry.id));
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'notification postponed');
}

// The entry's next attempt after the failure, with the start of its bounds, which the first bounded
// failure opens, a call to Teams or an upload the homeserver answered with a server error, and a
// failure without a bound leaves as it is; without one, no bound. A reaction the bridge set a moment
// ago, which the message does not list yet, waits for the end of the time Teams has to list it, which
// ends by itself (#428).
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
			? { attempts: entry.attempts + 1, delayMs: computeUnboundedDelayMs(entry.attempts, cause) }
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
