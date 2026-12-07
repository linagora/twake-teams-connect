import { eq, lte, sql } from 'drizzle-orm';

import { makeFailureIds, type HomeserverFailure } from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import {
	isSameTeamsUser,
	type AdapterFailure,
	type AdapterResult,
	type LinkAccess,
	type ResolvedIdentity
} from '../../product/port.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { ensurePortalRoom, type PortalRoomDeps } from '../bridging/portal-room.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen, findPersonSeen } from '../people-seen/people.js';
import { chatRequests } from './schema.js';

const CHAT_REQUEST_LOCK = 'twake-teams-connect:chat-request-worker';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// The user waits for the answer: seven attempts, the last six after 1, 2, 4, 8, 16 and 30 seconds,
// take about a minute.
const MAX_BACKOFF_MS = 30_000;
const MAX_ATTEMPTS = 7;

export interface ChatRequestWorkerDeps extends LinkAccessDeps, PortalRoomDeps {
	readonly stuckAfterMs: number;
	readonly onNoticeQueued: () => void;
}

type ChatRequest = typeof chatRequests.$inferSelect;

type ChatRequestOutcome = 'opened' | 'unsupported' | 'link_ended' | 'failed';

// What became of a request; a postponed one may pass on a later attempt.
type Opening =
	| {
			readonly kind: 'answered';
			readonly outcome: ChatRequestOutcome;
			readonly notice: Notice;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly reason: string; readonly ids: LogIds };

// Opens the 1:1 of each request through its link, or finds the one Teams holds, and its portal
// room, which the other member's ghost creates as for a message they write first, then answers in
// the bridge bot's direct chat. Its logs carry ids only: neither the address, nor the chat's id,
// which reads like an address.
export function makeChatRequestWorker(deps: ChatRequestWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CHAT_REQUEST_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'chat request pass failed',
		runPass: async (isStopping) => {
			const accesses: AccessCache = new Map();
			await handleDueEntries(
				() => fetchDueRequests(deps),
				(request) => handleRequest(deps, request, accesses),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

async function fetchDueRequests(deps: ChatRequestWorkerDeps): Promise<ChatRequest[]> {
	return deps.database.db
		.select()
		.from(chatRequests)
		.where(lte(chatRequests.nextAttemptAt, sql`now()`))
		.orderBy(chatRequests.requestedAt)
		.limit(BATCH_SIZE);
}

async function handleRequest(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	accesses: AccessCache
): Promise<void> {
	const ids: LogIds = { requestId: request.id, linkId: request.linkId, roomId: request.roomId };
	try {
		const opening = await openChat(deps, request, accesses, ids);
		if (opening.kind === 'postponed') {
			await postpone(deps, request, opening.reason, opening.ids);
		} else {
			await finish(deps, request, opening);
		}
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'chat request failed');
		await postpone(deps, request, 'error', ids);
	}
}

// Create chat names only the chat: its members tell who the other member is, for their ghost.
async function openChat(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	accesses: AccessCache,
	ids: LogIds
): Promise<Opening> {
	const { email } = request;
	// The link is gone, and its request with it: finish finds nothing left to answer.
	const ended = makeAnswered('link_ended', { kind: 'chatFailed', email }, ids);
	const [link] = await deps.database.db
		.select({ kind: links.kind })
		.from(links)
		.where(eq(links.id, request.linkId));
	if (link === undefined) return ended;
	const fresh = await fetchCachedAccess(deps, request.linkId, accesses, ids);
	if (fresh.kind === 'ended') return ended;
	if (fresh.kind === 'failed') return makePostponed(`refresh ${fresh.failure}`, ids);
	const { access } = fresh;
	const resolved = await resolveAddress(deps, request.linkId, access, email);
	if (!resolved.ok) return handleAdapterFailure(resolved.failure, 'resolve', email, ids);
	const accountType = link.kind === 'guest' ? 'Guest' : 'Member';
	const opened = await deps.adapter.createChat(access, accountType, resolved.value);
	if (!opened.ok) return handleAdapterFailure(opened.failure, 'create', email, ids);
	const { chatId } = opened.value;
	const listed = await fetchMembersAndSavePeopleSeen(deps, request.linkId, access, chatId);
	if (!listed.ok) return handleAdapterFailure(listed.failure, 'members', email, ids);
	const otherMember = listed.value.members.find((member) => !isSameTeamsUser(member, access));
	if (otherMember === undefined) {
		return makeAnswered(
			'failed',
			{ kind: 'chatFailed', email },
			{ ...ids, reason: 'no other member' }
		);
	}
	const room = await withChatLock(deps.database, chatId, () =>
		ensurePortalRoom(deps, chatId, otherMember, request.matrixUserId, ids)
	);
	if (!room.ok) return handleHomeserverFailure(room.failure, room.step, email, ids);
	return makeAnswered(
		'opened',
		{ kind: 'chatOpened', email },
		{ ...ids, portalRoomId: room.roomId }
	);
}

// A person the link saw is named by their Teams user id, anyone else by the address.
async function resolveAddress(
	deps: ChatRequestWorkerDeps,
	linkId: string,
	access: LinkAccess,
	email: string
): Promise<AdapterResult<ResolvedIdentity>> {
	const seen = await findPersonSeen(deps.database, linkId, email);
	return seen === null ? deps.adapter.resolveIdentity(access, email) : { ok: true, value: seen };
}

// UNSUPPORTED: the link cannot open the chat; NOT_FOUND from create chat: Teams does not know the
// address. Any other failure is answered at once, until #9 tries again what may pass later.
function handleAdapterFailure(
	failure: AdapterFailure,
	step: 'resolve' | 'create' | 'members',
	email: string,
	ids: LogIds
): Opening {
	const failureIds = { ...ids, reason: `${step} ${failure}` };
	if (failure === 'UNSUPPORTED' || (failure === 'NOT_FOUND' && step !== 'members')) {
		return makeAnswered('unsupported', { kind: 'chatUnsupported', email }, failureIds);
	}
	return makeAnswered('failed', { kind: 'chatFailed', email }, failureIds);
}

function handleHomeserverFailure(
	failure: HomeserverFailure,
	step: 'ghost' | 'room',
	email: string,
	ids: LogIds
): Opening {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? makePostponed(`${step} failed`, failureIds)
		: makeAnswered('failed', { kind: 'chatFailed', email }, { ...failureIds, reason: step });
}

// Deletes the request and queues its answer, in one transaction. A request whose link ended went
// with the link: it gets no answer, the user having unlinked.
async function finish(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	opening: Extract<Opening, { kind: 'answered' }>
): Promise<void> {
	const answered = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(chatRequests)
			.where(eq(chatRequests.id, request.id))
			.returning({ id: chatRequests.id });
		if (deleted.length === 0) return false;
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: request.roomId,
			notice: opening.notice
		});
		return true;
	});
	const ids = { ...opening.ids, outcome: opening.outcome };
	if (!answered) {
		deps.logger.info(ids, 'chat request ended with its link');
		return;
	}
	deps.onNoticeQueued();
	if (opening.outcome === 'failed') {
		deps.logger.error(ids, 'chat request answered');
	} else {
		deps.logger.info(ids, 'chat request answered');
	}
}

// Postponed with an exponential backoff, and answered as failed once its attempts are spent.
async function postpone(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	reason: string,
	ids: LogIds
): Promise<void> {
	const attempts = request.attempts + 1;
	if (attempts >= MAX_ATTEMPTS) {
		await finish(deps, request, {
			kind: 'answered',
			outcome: 'failed',
			notice: { kind: 'chatFailed', email: request.email },
			ids: { ...ids, reason, attempts }
		});
		return;
	}
	const delayMs = computeBackoffMs(request.attempts, MAX_BACKOFF_MS);
	await deps.database.db
		.update(chatRequests)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(chatRequests.id, request.id));
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'chat request postponed');
}

function makeAnswered(outcome: ChatRequestOutcome, notice: Notice, ids: LogIds): Opening {
	return { kind: 'answered', outcome, notice, ids };
}

function makePostponed(reason: string, ids: LogIds): Opening {
	return { kind: 'postponed', reason, ids };
}
