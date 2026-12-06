import { setTimeout as sleep } from 'node:timers/promises';
import { and, asc, eq, lte, sql } from 'drizzle-orm';

import { findMessageText, stripReplyFallback, type MessageText } from '../../homeserver/events.js';
import { makeFailureIds, type HomeserverGateway } from '../../homeserver/gateway.js';
import type { DatabaseHandle } from '../../infra/db.js';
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
import {
	isSameTeamsUser,
	type AdapterResult,
	type ChatMember,
	type LinkAccess,
	type SentMessage
} from '../../product/port.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import type { GhostDirectory } from '../bridging/ghosts.js';
import { saveMessageMapping } from '../bridging/message-map.js';
import type { MessageDirection } from '../bridging/schema.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen } from '../people-seen/people.js';
import { makeSendPacer, type PacedSend, type SendPacer } from './pacing.js';
import { sendQueue } from './schema.js';

const SEND_QUEUE_LOCK = 'twake-teams-connect:send-queue-worker';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
// A wait for the pace up to this is spent at once, so that the tenant's, 60 ms, never makes a
// message read its chat and its text again.
const LONGEST_PACE_SLEEP_MS = 100;
const TO_TEAMS: MessageDirection = 'matrix_to_teams';

export interface SendQueueWorkerDeps extends LinkAccessDeps {
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly metrics: Metrics;
	readonly stuckAfterMs: number;
}

interface SendEntry {
	readonly eventId: string;
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly sender: string;
	readonly attempts: number;
}

type NotSentOutcome = 'unsupported' | 'failed';

// What a send needs, once a link of the sender is found in the chat and the text read again.
type Preparation =
	| ReadySend
	| {
			readonly kind: 'not_sent';
			readonly outcome: NotSentOutcome;
			readonly reason: string;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly reason: string; readonly ids: LogIds };

interface ReadySend {
	readonly kind: 'ready';
	readonly linkId: string;
	readonly access: LinkAccess;
	readonly text: string;
	readonly ids: LogIds;
}

// What the sends of a pass share. The accesses last the pass; the pacing outlives it.
interface SendPass {
	readonly accesses: AccessCache;
	readonly pacer: SendPacer;
	// Runs a pass once a message that waits for its pace falls due. It only arms a timer, which
	// cannot fail.
	readonly wakeAfter: (delayMs: number) => void;
}

// Sends the queued messages to Teams, each chat's in the order they came, through a link of their
// sender whose Teams account is in the chat, checked on every message, at Graph's pace. An entry
// that cannot be sent yet waits for its next attempt, with an exponential backoff and no cap until
// #9 bounds it, and holds back the rest of its chat meanwhile. Until #9 retries a send Teams
// throttled, or that never left the bridge, a send that fails is not tried again.
export function makeSendQueueWorker(deps: SendQueueWorkerDeps): Worker {
	const pacer = makeSendPacer();
	const worker: Worker = makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: SEND_QUEUE_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'send queue pass failed',
		runPass: async (isStopping) => {
			const pass: SendPass = {
				accesses: new Map(),
				pacer,
				wakeAfter: (delayMs) => {
					setTimeout(() => worker.wake(), delayMs).unref();
				}
			};
			await handleDueEntries(
				() => fetchDueChatHeads(deps),
				(entry) =>
					withLogContext({ correlationId: makeMatrixCorrelationId(entry.eventId) }, () =>
						sendEntry(deps, entry, pass)
					),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
	return worker;
}

export async function countWaitingMessages(database: DatabaseHandle): Promise<number> {
	const [waiting] = await database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(sendQueue)
		.where(eq(sendQueue.state, 'pending'));
	return waiting?.count ?? 0;
}

async function fetchDueChatHeads(deps: SendQueueWorkerDeps): Promise<SendEntry[]> {
	const { db } = deps.database;
	const heads = db
		.selectDistinctOn([sendQueue.teamsChatId], {
			eventId: sendQueue.eventId,
			position: sendQueue.position,
			roomId: sendQueue.roomId,
			teamsChatId: sendQueue.teamsChatId,
			sender: sendQueue.sender,
			attempts: sendQueue.attempts,
			nextAttemptAt: sendQueue.nextAttemptAt
		})
		.from(sendQueue)
		.where(eq(sendQueue.state, 'pending'))
		.orderBy(sendQueue.teamsChatId, sendQueue.position)
		.as('heads');
	return db
		.select({
			eventId: heads.eventId,
			roomId: heads.roomId,
			teamsChatId: heads.teamsChatId,
			sender: heads.sender,
			attempts: heads.attempts
		})
		.from(heads)
		.where(lte(heads.nextAttemptAt, sql`now()`))
		.orderBy(heads.position)
		.limit(BATCH_SIZE);
}

// The send holds the chat's lock until its message is mapped. Its logs name the portal room, not
// the chat: a 1:1's id reads like an email address. The chat's pace is known before the message is
// prepared, its link's and its tenant's only after.
async function sendEntry(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	pass: SendPass
): Promise<void> {
	const ids: LogIds = { eventId: entry.eventId, roomId: entry.roomId };
	try {
		const computeChatWaitMs = (): number => pass.pacer.computeChatWaitMs(entry.teamsChatId);
		if (!(await waitOrDefer(deps, entry, pass, computeChatWaitMs, ids))) return;
		await withChatLock(deps.database, entry.teamsChatId, async () => {
			const prepared = await prepareSend(deps, entry, pass.accesses, ids);
			if (prepared.kind === 'postponed') {
				await postpone(deps, entry, prepared.reason, prepared.ids);
				return;
			}
			if (prepared.kind === 'not_sent') {
				await finishNotSent(deps, entry, prepared.outcome, prepared.reason, prepared.ids);
				return;
			}
			const paced: PacedSend = {
				teamsChatId: entry.teamsChatId,
				linkId: prepared.linkId,
				tenantId: prepared.access.tenantId
			};
			const computeWaitMs = (): number => pass.pacer.computeWaitMs(paced);
			if (!(await waitOrDefer(deps, entry, pass, computeWaitMs, prepared.ids))) return;
			if (!(await markSending(deps, entry))) return;
			const sent = await sendAndRecord(deps, pass.pacer, paced, prepared);
			if (!sent.ok) {
				const outcome = sent.failure === 'UNSUPPORTED' ? 'unsupported' : 'failed';
				await finishNotSent(deps, entry, outcome, `send ${sent.failure}`, prepared.ids);
				return;
			}
			await finishSent(deps, entry, sent.value.id, prepared.ids);
		});
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'send failed');
		await postpone(deps, entry, 'error', ids);
	}
}

// Tells whether the message may go now. A short wait is spent at once, and checked again since a
// timer may end a little early. A longer one would hold back every other chat: the message falls
// due again once it is over instead, which counts as no attempt. Its due time is set on the
// database's clock, which the woken pass compares it with: the bridge's may be ahead.
async function waitOrDefer(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	pass: SendPass,
	computeWaitMs: () => number,
	ids: LogIds
): Promise<boolean> {
	for (let waitMs = computeWaitMs(); waitMs > 0; waitMs = computeWaitMs()) {
		const delayMs = Math.ceil(waitMs);
		if (delayMs > LONGEST_PACE_SLEEP_MS) {
			await deps.database.db
				.update(sendQueue)
				.set({ nextAttemptAt: sql`now() + make_interval(secs => ${delayMs / 1_000})` })
				.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, 'pending')));
			pass.wakeAfter(delayMs);
			deps.logger.debug({ ...ids, delayMs }, 'send paced');
			return false;
		}
		await sleep(delayMs);
	}
	return true;
}

// Every send the adapter answers counts toward the pace, whatever the answer: the bridge does not
// know whether Graph counts a refused call against its limits, and pacing one it did not costs only
// a delay. An UNSUPPORTED answer, which makes no call, costs the same delay.
async function sendAndRecord(
	deps: SendQueueWorkerDeps,
	pacer: SendPacer,
	paced: PacedSend,
	prepared: ReadySend
): Promise<AdapterResult<SentMessage>> {
	try {
		return await deps.adapter.sendMessage(prepared.access, paced.teamsChatId, prepared.text);
	} finally {
		pacer.recordSend(paced);
	}
}

// A link of the sender reaches the chat when Teams lists its account among the chat's members. The
// links are tried oldest first; one whose refresh or listing failed, which may pass later, postpones
// the message only when no other reaches the chat.
async function prepareSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	accesses: AccessCache,
	ids: LogIds
): Promise<Preparation> {
	const senderLinks = await deps.database.db
		.select({ id: links.id })
		.from(links)
		.where(eq(links.matrixUserId, entry.sender))
		.orderBy(asc(links.linkedAt));
	let postponed: Preparation | null = null;
	for (const link of senderLinks) {
		const linkIds = { ...ids, linkId: link.id };
		const fresh = await fetchCachedAccess(deps, link.id, accesses, linkIds);
		if (fresh.kind === 'ended') continue;
		if (fresh.kind === 'failed') {
			postponed ??= makePostponed(`refresh ${fresh.failure}`, linkIds);
			continue;
		}
		const listed = await fetchMembersAndSavePeopleSeen(
			deps,
			link.id,
			fresh.access,
			entry.teamsChatId
		);
		// NOT_FOUND: the link's account is not in the chat. UNSUPPORTED: the link cannot tell. Any
		// other failure may pass on a later attempt.
		if (!listed.ok) {
			if (listed.failure !== 'NOT_FOUND' && listed.failure !== 'UNSUPPORTED') {
				postponed ??= makePostponed(`members ${listed.failure}`, linkIds);
			}
			continue;
		}
		const { members } = listed.value;
		if (members.some((member) => isSameTeamsUser(member, fresh.access))) {
			return fetchTextToSend(
				deps,
				entry,
				{ linkId: link.id, access: fresh.access },
				members,
				linkIds
			);
		}
	}
	return postponed ?? makeNotSent('failed', 'no link of the sender in the chat', ids);
}

// No message body is stored: the text is read again from the homeserver, as the ghost of the
// chat's other member, who is in the portal room.
async function fetchTextToSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	link: Pick<ReadySend, 'linkId' | 'access'>,
	members: readonly ChatMember[],
	ids: LogIds
): Promise<Preparation> {
	const other = members.find((member) => !isSameTeamsUser(member, link.access));
	if (other === undefined) return makeNotSent('failed', 'no other member in the chat', ids);
	const ghostUserId = deps.ghosts.makeGhostUserId(other.teamsUserId);
	const read = await deps.gateway.fetchEvent(ghostUserId, entry.roomId, entry.eventId);
	if (!read.ok) {
		const failureIds = makeFailureIds(read.failure, ids);
		return read.failure.kind === 'transient'
			? makePostponed('event read failed', failureIds)
			: makeNotSent('failed', 'event read failed', failureIds);
	}
	const message = findMessageText(read.value);
	const text = message === null ? '' : computeTeamsText(message);
	// The message was redacted since it was queued, or it is a reply that only quotes.
	if (text === '') return makeNotSent('failed', 'no text left', ids);
	return { kind: 'ready', ...link, text, ids };
}

// A reply crosses as a plain message, without the fallback that quotes its message. Teams has no
// emote: one reads as Matrix clients show it, after an asterisk.
function computeTeamsText(message: MessageText): string {
	const text = message.isReply ? stripReplyFallback(message.text) : message.text;
	return message.kind === 'emote' ? `* ${text}` : text;
}

// Teams makes a new message of each send: an entry left sending is never sent again (#8). Only a
// pending entry turns sending, so that no other pass sends it.
async function markSending(deps: SendQueueWorkerDeps, entry: SendEntry): Promise<boolean> {
	const marked = await deps.database.db
		.update(sendQueue)
		.set({ state: 'sending', attempts: entry.attempts + 1 })
		.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, 'pending')))
		.returning({ eventId: sendQueue.eventId });
	return marked.length > 0;
}

async function finishSent(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	teamsMessageId: string,
	ids: LogIds
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		await saveMessageMapping(tx, {
			teamsChatId: entry.teamsChatId,
			teamsMessageId,
			eventId: entry.eventId,
			direction: TO_TEAMS
		});
		await tx.update(sendQueue).set({ state: 'sent' }).where(eq(sendQueue.eventId, entry.eventId));
	});
	deps.metrics.messages.inc({ direction: TO_TEAMS, outcome: 'sent' });
	deps.logger.info({ ...ids, messageId: teamsMessageId, outcome: 'sent' }, 'message sent');
}

async function finishNotSent(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	outcome: NotSentOutcome,
	reason: string,
	ids: LogIds
): Promise<void> {
	await deps.database.db
		.update(sendQueue)
		.set({ state: 'failed' })
		.where(eq(sendQueue.eventId, entry.eventId));
	deps.metrics.messages.inc({ direction: TO_TEAMS, outcome });
	const level = outcome === 'failed' ? 'error' : 'warn';
	deps.logger[level]({ ...ids, outcome, reason }, 'message not sent');
}

// Only a pending entry waits for another attempt. One already sending stays as it is: whether
// Teams got it is unknown, and it is never sent again (#8, #9).
async function postpone(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	reason: string,
	ids: LogIds
): Promise<void> {
	const attempts = entry.attempts + 1;
	const delayMs = computeBackoffMs(entry.attempts, MAX_BACKOFF_MS);
	const postponed = await deps.database.db
		.update(sendQueue)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, 'pending')))
		.returning({ eventId: sendQueue.eventId });
	if (postponed.length === 0) {
		deps.logger.error({ ...ids, reason }, 'send outcome unknown');
		return;
	}
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'send postponed');
}

function makeNotSent(outcome: NotSentOutcome, reason: string, ids: LogIds): Preparation {
	return { kind: 'not_sent', outcome, reason, ids };
}

function makePostponed(reason: string, ids: LogIds): Preparation {
	return { kind: 'postponed', reason, ids };
}
