import { and, asc, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import { makeFailureIds, type HomeserverFailure } from '../../homeserver/gateway.js';
import { fetchMessageText } from '../../homeserver/message-text.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { CATALOGUES } from '../../i18n/catalogue.js';
import type { Language } from '../../i18n/languages.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import { findOwnWords, REOPEN_OFFER_CHATS, type NoticeAudience } from '../../notices.js';
import type { ResolvedIdentity } from '../../product/port.js';
import {
	computeNextAttempt,
	countRetry,
	isTemporary,
	makeFailedCall,
	type FailedCall,
	type TemporaryFailure
} from '../bridging/retry.js';
import { portalRooms } from '../bridging/schema.js';
import { openOneOnOne, type OneOnOneOpeningDeps } from '../chat-request/opening.js';
import { fetchCachedAccess, type AccessCache } from '../link/access.js';
import { links } from '../link/schema.js';
import { findPersonSeenById } from '../people-seen/people.js';
import { sendQueue, type SendState } from '../send-queue/schema.js';
import { makeChatList, OFFER_LIFETIME_SECONDS } from './command.js';
import { chatReopenings, reopenOffers, type ReopeningOutcome } from './schema.js';

// A lock of its own, so that a request for many chats never holds back a `chat`.
const REOPENING_LOCK = 'twake-teams-connect:chat-reopening-worker';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// Each step of a reopening has ten attempts, within some five minutes, unless Teams asks for a wait:
// one longer than half an hour ends it.
const RETRY_BOUNDS = { maxAttempts: 10, maxMs: 30 * 60_000 } as const;
const MAX_BACKOFF_MS = 60_000;
// How long the homeserver has to give the first message back to the bridge, whose send queue takes it
// to Teams.
const QUEUING_LIMIT_SECONDS = 5 * 60;
// The send queue is done with the message: it reached Teams, or did not, or may have.
const SETTLED_SENDS = ['sent', 'failed', 'unknown'] as const satisfies readonly SendState[];

export interface ReopeningWorkerDeps extends OneOnOneOpeningDeps {
	// The language of the messages the bridge writes in a person's name, which the offer showed them.
	readonly fetchNoticeLanguage: (audience: NoticeAudience) => Promise<Language>;
	readonly stuckAfterMs: number;
	readonly onNoticeQueued: () => void;
}

type Reopening = typeof chatReopenings.$inferSelect;

// A reopening whose next step may go, with what became of its first message in the send queue; null
// while the queue does not hold it.
interface DueReopening {
	readonly reopening: Reopening;
	readonly sendState: SendState | null;
}

// What a step made of its reopening: the chat is open; its first message is written; it ended; the
// step failed, may pass later, and ends the reopening so once past its bounds; or the link ended, and
// the reopening with it.
type Progress =
	| { readonly kind: 'opened'; readonly newRoomId: string }
	| { readonly kind: 'written'; readonly messageEventId: string }
	| { readonly kind: 'ended'; readonly outcome: ReopeningOutcome; readonly ids: LogIds }
	| {
			readonly kind: 'postponed';
			readonly cause: TemporaryFailure;
			readonly lastOutcome: ReopeningOutcome;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'gone' };

// Reopens each chat of a confirmed request through the person's guest account, one step at a time,
// each saved before the next, so that a restart goes on from there: it opens the 1:1 with the same
// Teams user and its portal room; writes the first message there in the person's name; waits until it
// reached Teams; then writes in the old chat, while the licensed account can, that the person moved.
// Once none of a request's chats waits, the bridge bot answers it whole. Its logs carry ids only.
export function makeReopeningWorker(deps: ReopeningWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: REOPENING_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'chat reopening pass failed',
		runPass: async (isStopping) => {
			const accesses: AccessCache = new Map();
			await deleteEndedOffers(deps);
			await handleDueEntries(
				() => fetchDueReopenings(deps),
				(due) => handleReopening(deps, due, accesses),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
			await answerEndedRequests(deps);
		}
	});
}

async function deleteEndedOffers({ database }: ReopeningWorkerDeps): Promise<void> {
	await database.db
		.delete(reopenOffers)
		.where(
			lte(reopenOffers.offeredAt, sql`now() - make_interval(secs => ${OFFER_LIFETIME_SECONDS})`)
		);
}

// The reopenings whose next step may go, those of each request in turn: a person with a hundred chats
// holds back nobody else's. One whose first message is written waits until the send queue is done with
// it, or never got it.
async function fetchDueReopenings({ database }: ReopeningWorkerDeps): Promise<DueReopening[]> {
	const { db } = database;
	const due = db
		.select({
			id: chatReopenings.id,
			sendState: sql<SendState | null>`${sendQueue.state}`.as('send_state'),
			place:
				sql<number>`row_number() over (partition by ${chatReopenings.requestId} order by ${chatReopenings.id})`.as(
					'place'
				)
		})
		.from(chatReopenings)
		.leftJoin(sendQueue, eq(sendQueue.eventId, chatReopenings.messageEventId))
		.where(
			and(
				isNull(chatReopenings.outcome),
				lte(chatReopenings.nextAttemptAt, sql`now()`),
				or(
					isNull(chatReopenings.messageEventId),
					inArray(sendQueue.state, SETTLED_SENDS),
					and(
						isNull(sendQueue.state),
						lte(
							chatReopenings.messageWrittenAt,
							sql`now() - make_interval(secs => ${QUEUING_LIMIT_SECONDS})`
						)
					)
				)
			)
		)
		.as('due');
	return db
		.select({ reopening: chatReopenings, sendState: due.sendState })
		.from(chatReopenings)
		.innerJoin(due, eq(due.id, chatReopenings.id))
		.orderBy(due.place, chatReopenings.id)
		.limit(BATCH_SIZE);
}

async function handleReopening(
	deps: ReopeningWorkerDeps,
	due: DueReopening,
	accesses: AccessCache
): Promise<void> {
	const { reopening } = due;
	const ids: LogIds = {
		requestId: reopening.requestId,
		reopeningId: reopening.id,
		linkId: reopening.linkId,
		roomId: reopening.oldRoomId
	};
	try {
		await saveProgress(deps, reopening, await advance(deps, due, accesses, ids));
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'chat reopening failed');
		const cause: TemporaryFailure = { reason: 'error', call: null };
		await saveProgress(deps, reopening, {
			kind: 'postponed',
			cause,
			lastOutcome: computeOutcomeSoFar(due),
			ids
		});
	}
}

// What a reopening that stops where it stands comes to.
function computeOutcomeSoFar({ reopening, sendState }: DueReopening): ReopeningOutcome {
	if (reopening.newRoomId === null) return 'not_opened';
	return sendState === 'sent' ? 'reopened' : 'not_told';
}

async function advance(
	deps: ReopeningWorkerDeps,
	{ reopening, sendState }: DueReopening,
	accesses: AccessCache,
	ids: LogIds
): Promise<Progress> {
	const { newRoomId, messageEventId } = reopening;
	if (newRoomId === null) return openChat(deps, reopening, accesses, ids);
	const roomIds = { ...ids, newRoomId };
	if (messageEventId === null) return writeFirstMessage(deps, reopening, newRoomId, roomIds);
	if (sendState !== 'sent') {
		const reason = sendState === null ? 'message not queued' : `message ${sendState}`;
		return { kind: 'ended', outcome: 'not_told', ids: { ...roomIds, reason } };
	}
	return tellOldChat(deps, reopening, roomIds);
}

// Opens the 1:1 with the chat's Teams user through the guest link, and its portal room, or finds
// those there are. Own words that the direct chat no longer holds stop it first: the person took back
// what they confirmed.
async function openChat(
	deps: ReopeningWorkerDeps,
	reopening: Reopening,
	accesses: AccessCache,
	ids: LogIds
): Promise<Progress> {
	const { linkId, matrixUserId, teamsUserId } = reopening;
	const stop = (reason: string, moreIds: LogIds = ids): Progress => ({
		kind: 'ended',
		outcome: 'not_opened',
		ids: { ...moreIds, reason }
	});
	const failCall = (step: string, call: FailedCall): Progress =>
		isTemporary(call.failure)
			? postpone({ reason: `${step} ${call.failure}`, call }, 'not_opened', ids)
			: stop(`${step} ${call.failure}`);
	const message = await fetchMessage(deps, reopening, 'new');
	if (!message.ok) return failHomeserver('own words', message.failure, 'not_opened', ids);
	if (message.value === null) return stop('own words gone');
	const [link] = await deps.database.db
		.select({ kind: links.kind, tenantId: links.tenantId })
		.from(links)
		.where(eq(links.id, linkId));
	if (link === undefined) return { kind: 'gone' };
	const fresh = await fetchCachedAccess(deps, linkId, accesses, ids);
	if (fresh.kind === 'ended') return { kind: 'gone' };
	if (fresh.kind === 'failed') return failCall('refresh', makeFailedCall('refreshAccess', fresh));
	// The chat's Teams user has one id, their own tenant's, in the chats of every tenant.
	const person: ResolvedIdentity = (await findPersonSeenById(
		deps.database,
		linkId,
		teamsUserId
	)) ?? {
		tenantId: link.tenantId,
		userReference: teamsUserId,
		type: 'Member',
		isVerified: false
	};
	const opened = await openOneOnOne(
		deps,
		{
			linkId,
			link: { matrixUserId, kind: link.kind, tenantId: link.tenantId },
			access: fresh.access,
			accesses,
			person
		},
		ids
	);
	switch (opened.kind) {
		case 'opened':
			return { kind: 'opened', newRoomId: opened.roomId };
		case 'callFailed':
			return failCall(opened.step, opened.call);
		case 'noOtherMember':
			return stop('no other member');
		case 'encrypted':
			return stop('portal room encrypted', { ...ids, newRoomId: opened.roomId });
		case 'roomFailed':
			return failHomeserver(opened.step, opened.failure, 'not_opened', ids);
	}
}

// Writes the first message of the new chat in the person's name. The homeserver gives it back to the
// bridge, as any message they write there, and the send queue takes it to Teams.
async function writeFirstMessage(
	deps: ReopeningWorkerDeps,
	reopening: Reopening,
	newRoomId: string,
	ids: LogIds
): Promise<Progress> {
	const message = await fetchMessage(deps, reopening, 'new');
	if (!message.ok) return failHomeserver('own words', message.failure, 'not_told', ids);
	if (message.value === null) {
		return { kind: 'ended', outcome: 'not_told', ids: { ...ids, reason: 'own words gone' } };
	}
	const written = await deps.gateway.writeAsUser(
		reopening.matrixUserId,
		newRoomId,
		message.value,
		makeTransactionId(reopening, 'new')
	);
	return written.ok
		? { kind: 'written', messageEventId: written.value }
		: failHomeserver('message', written.failure, 'not_told', ids);
}

// Writes in the old chat, in the person's name, that they moved, while the link of the licensed
// account serves. The chat is reopened whatever comes of it: a message that does not reach Teams has
// its own notice in the old room.
async function tellOldChat(
	deps: ReopeningWorkerDeps,
	reopening: Reopening,
	ids: LogIds
): Promise<Progress> {
	const { matrixUserId, oldRoomId } = reopening;
	const end = (oldChat: string): Progress => ({
		kind: 'ended',
		outcome: 'reopened',
		ids: { ...ids, oldChat }
	});
	const [served] = await deps.database.db
		.select({ linkId: links.id })
		.from(portalRooms)
		.innerJoin(
			links,
			and(
				eq(links.matrixUserId, portalRooms.internalUserId),
				eq(links.tenantId, portalRooms.accountTenantId),
				eq(links.kind, 'licensed'),
				isNull(links.brokenAt)
			)
		)
		.where(and(eq(portalRooms.roomId, oldRoomId), isNull(portalRooms.encryptedAt)));
	if (served === undefined) return end('no link');
	const message = await fetchMessage(deps, reopening, 'old');
	if (!message.ok) return failHomeserver('own words', message.failure, 'reopened', ids);
	if (message.value === null) return end('own words gone');
	const written = await deps.gateway.writeAsUser(
		matrixUserId,
		oldRoomId,
		message.value,
		makeTransactionId(reopening, 'old')
	);
	return written.ok ? end('told') : failHomeserver('message', written.failure, 'reopened', ids);
}

// The text of a message the bridge writes in the person's name: their own words, read again from the
// message that gave them, null once it holds none; or the bridge's, in their language.
async function fetchMessage(
	{ gateway, fetchNoticeLanguage }: ReopeningWorkerDeps,
	{ matrixUserId, roomId, newWordsEventId, oldWordsEventId }: Reopening,
	message: 'new' | 'old'
): Promise<
	| { readonly ok: true; readonly value: string | null }
	| { readonly ok: false; readonly failure: HomeserverFailure }
> {
	const eventId = message === 'new' ? newWordsEventId : oldWordsEventId;
	if (eventId === null) {
		const language = await fetchNoticeLanguage({ kind: 'person', matrixUserId });
		const { inNewChat, inOldChat } = CATALOGUES[language].bot.reopenings.messages;
		return { ok: true, value: message === 'new' ? inNewChat : inOldChat };
	}
	const read = await fetchMessageText(gateway, roomId, eventId);
	if (!read.ok) return read;
	return { ok: true, value: read.value === null ? null : findOwnWords(read.value) };
}

// The same for every attempt, so that the homeserver keeps one message.
function makeTransactionId({ requestId, id }: Reopening, message: 'new' | 'old'): string {
	return `reopening-${requestId}-${String(id)}-${message}`;
}

function postpone(cause: TemporaryFailure, lastOutcome: ReopeningOutcome, ids: LogIds): Progress {
	return { kind: 'postponed', cause, lastOutcome, ids };
}

// A homeserver that fails for now is asked again; one that refuses ends the reopening where it stands.
function failHomeserver(
	step: string,
	failure: HomeserverFailure,
	outcome: ReopeningOutcome,
	ids: LogIds
): Progress {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? postpone({ reason: `${step} failed`, call: null }, outcome, failureIds)
		: { kind: 'ended', outcome, ids: { ...failureIds, reason: `${step} refused` } };
}

async function saveProgress(
	deps: ReopeningWorkerDeps,
	reopening: Reopening,
	progress: Progress
): Promise<void> {
	switch (progress.kind) {
		case 'opened':
			return save(deps, reopening, { newRoomId: progress.newRoomId, attempts: 0 });
		case 'written':
			return save(deps, reopening, {
				messageEventId: progress.messageEventId,
				messageWrittenAt: new Date(),
				attempts: 0
			});
		case 'ended':
			await save(deps, reopening, { outcome: progress.outcome });
			logOutcome(deps, progress.outcome, progress.ids);
			return;
		case 'postponed': {
			const { cause, lastOutcome, ids } = progress;
			const { reason, call } = cause;
			const { attempts, delayMs } = computeNextAttempt(
				RETRY_BOUNDS,
				reopening.attempts,
				new Date(),
				cause,
				MAX_BACKOFF_MS
			);
			if (delayMs === null) {
				await save(deps, reopening, { outcome: lastOutcome });
				logOutcome(deps, lastOutcome, { ...ids, reason, attempts });
				return;
			}
			await save(deps, reopening, { attempts, nextAttemptAt: new Date(Date.now() + delayMs) });
			countRetry(deps.metrics, call);
			deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'chat reopening postponed');
			return;
		}
		// Its row went with the link.
		case 'gone':
			return;
	}
}

async function save(
	{ database }: ReopeningWorkerDeps,
	{ id }: Reopening,
	values: Partial<typeof chatReopenings.$inferInsert>
): Promise<void> {
	await database.db.update(chatReopenings).set(values).where(eq(chatReopenings.id, id));
}

function logOutcome({ logger }: ReopeningWorkerDeps, outcome: ReopeningOutcome, ids: LogIds): void {
	if (outcome === 'reopened') logger.info({ ...ids, outcome }, 'chat reopening ended');
	else logger.warn({ ...ids, outcome }, 'chat reopening ended');
}

// Answers each request none of whose chats waits, and deletes its reopenings, in one transaction. A
// chat whose guest link ended meanwhile went with the link and is not named, the person having
// unlinked; a request whose every link ended has nothing left to answer.
async function answerEndedRequests(deps: ReopeningWorkerDeps): Promise<void> {
	const { db } = deps.database;
	const ended = await db
		.select({ requestId: chatReopenings.requestId })
		.from(chatReopenings)
		.groupBy(chatReopenings.requestId)
		.having(sql`bool_and(${chatReopenings.outcome} is not null)`);
	for (const { requestId } of ended) await answerRequest(deps, requestId);
}

async function answerRequest(deps: ReopeningWorkerDeps, requestId: string): Promise<void> {
	const { findTenantName } = deps.linkNotices;
	const answered = await deps.database.db.transaction(async (tx) => {
		const rows = await tx
			.select({ reopening: chatReopenings, tenantId: links.tenantId })
			.from(chatReopenings)
			.innerJoin(links, eq(links.id, chatReopenings.linkId))
			.where(eq(chatReopenings.requestId, requestId))
			.orderBy(asc(chatReopenings.id));
		const [first] = rows;
		if (first === undefined) return null;
		const listChats = (outcome: ReopeningOutcome): ReturnType<typeof makeChatList> =>
			makeChatList(
				rows
					.filter(({ reopening }) => reopening.outcome === outcome)
					.map(({ reopening, tenantId }) => ({
						roomId: reopening.oldRoomId,
						tenant: findTenantName(tenantId)
					})),
				REOPEN_OFFER_CHATS
			);
		const reopened = rows.filter(({ reopening }) => reopening.outcome === 'reopened').length;
		const { roomId, matrixUserId } = first.reopening;
		await tx.delete(chatReopenings).where(eq(chatReopenings.requestId, requestId));
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId,
			notice: {
				kind: 'reopenDone',
				reopened,
				notOpened: listChats('not_opened'),
				notTold: listChats('not_told')
			},
			audience: { kind: 'person', matrixUserId }
		});
		return { roomId, chats: rows.length, reopened };
	});
	if (answered === null) return;
	deps.onNoticeQueued();
	deps.logger.info({ requestId, ...answered }, 'chat reopening request answered');
}
