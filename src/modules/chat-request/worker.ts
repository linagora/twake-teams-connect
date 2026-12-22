import { eq, lte, sql } from 'drizzle-orm';

import { makeFailureIds, type HomeserverFailure } from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import {
	isSameTeamsUser,
	type AdapterResult,
	type LinkAccess,
	type ResolvedIdentity
} from '../../product/port.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { showGhostPhotos, showPortalRoomPhoto } from '../bridging/ghost-photos.js';
import {
	ensurePortalRoom,
	saveHistoryImported,
	type PortalRoomDeps,
	type PortalRoomStep
} from '../bridging/portal-room.js';
import {
	computeNextAttempt,
	countRateLimited,
	countRetry,
	isTemporary,
	makeFailedCall,
	type FailedCall,
	type TemporaryFailure
} from '../bridging/retry.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen, findPersonSeen } from '../people-seen/people.js';
import { chatRequests } from './schema.js';

const CHAT_REQUEST_LOCK = 'twake-teams-connect:chat-request-worker';
const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// The user waits for the answer: seven attempts, the last six after 1, 2, 4, 8, 16 and 30 seconds,
// take about a minute; with the waits Teams asks for, the last falls within two minutes of the
// request, or the request is answered as failed at once.
const MAX_BACKOFF_MS = 30_000;
const REQUEST_BOUNDS = { maxAttempts: 7, maxMs: 2 * 60_000 } as const;

export interface ChatRequestWorkerDeps extends LinkAccessDeps, PortalRoomDeps {
	readonly stuckAfterMs: number;
	readonly onNoticeQueued: () => void;
}

type ChatRequest = typeof chatRequests.$inferSelect;

type ChatRequestOutcome = 'opened' | 'unsupported' | 'link_ended' | 'link_broken' | 'failed';

// What became of a request; a postponed one may pass on a later attempt.
type Opening =
	| {
			readonly kind: 'answered';
			readonly outcome: ChatRequestOutcome;
			readonly notice: Notice;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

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
			await postpone(deps, request, opening.cause, opening.ids);
		} else {
			await finish(deps, request, opening);
		}
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'chat request failed');
		await postpone(deps, request, { reason: 'error', call: null }, ids);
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
		.select({ kind: links.kind, tenantId: links.tenantId })
		.from(links)
		.where(eq(links.id, request.linkId));
	if (link === undefined) return ended;
	// The address the request asks for, and the tenant of the link it goes through.
	const answerNames = { email, tenant: deps.linkNotices.findTenantName(link.tenantId) };
	const fresh = await fetchCachedAccess(deps, request.linkId, accesses, ids);
	if (fresh.kind === 'ended') return ended;
	if (fresh.kind === 'failed') {
		// The refresh counted its own 429, where the token endpoint answered.
		const call = makeFailedCall('refreshAccess', fresh);
		return handleAdapterFailure(call, 'refresh', answerNames, ids);
	}
	const { access } = fresh;
	const resolved = await resolveAddress(deps, request.linkId, access, email);
	if (!resolved.ok) {
		const call = makeFailedCall('resolveIdentity', resolved);
		countRateLimited(deps.metrics, call);
		return handleAdapterFailure(call, 'resolve', answerNames, ids);
	}
	const accountType = link.kind === 'guest' ? 'Guest' : 'Member';
	const opened = await deps.adapter.createChat(access, accountType, resolved.value);
	if (!opened.ok) {
		const call = makeFailedCall('createChat', opened);
		countRateLimited(deps.metrics, call);
		return handleAdapterFailure(call, 'create', answerNames, ids);
	}
	const { chatId } = opened.value;
	const listed = await fetchMembersAndSavePeopleSeen(deps, request.linkId, access, chatId);
	if (!listed.ok) {
		const call = makeFailedCall('listMembers', listed);
		countRateLimited(deps.metrics, call);
		return handleAdapterFailure(call, 'members', answerNames, ids);
	}
	const otherMember = listed.value.members.find((member) => !isSameTeamsUser(member, access));
	if (otherMember === undefined) {
		return makeAnswered(
			'failed',
			{ kind: 'chatFailed', email },
			{ ...ids, reason: 'no other member' }
		);
	}
	// The internal user opens the chat and writes first: the room imports no history, which would
	// come after their messages, and the rest of a history still to come stops (#98). The room
	// opens with its opening notice, as any portal room does.
	const room = await withChatLock(deps.database, chatId, async () => {
		const ensured = await ensurePortalRoom(
			deps,
			chatId,
			otherMember,
			{ matrixUserId: request.matrixUserId, kind: link.kind, tenantId: link.tenantId },
			{ historyState: 'imported', sentAt: null },
			ids
		);
		if (!ensured.ok) return ensured;
		await saveHistoryImported(deps.database.db, chatId);
		// The ghost shows its Teams user's photo before they write (#168).
		const source = { linkId: request.linkId, tenantId: access.tenantId, accesses, ids };
		await showGhostPhotos(deps, source, ensured.roomId, [otherMember]);
		await showPortalRoomPhoto(deps, { ...ids, roomId: ensured.roomId }, ensured.ghost.userId);
		return ensured;
	});
	// A room the bridge found encrypted it relays no more (#12): the chat cannot open there again.
	if (!room.ok && room.step === 'encrypted') {
		return makeAnswered(
			'unsupported',
			{ kind: 'chatEncrypted', email },
			{ ...ids, portalRoomId: room.roomId, reason: 'portal room encrypted' }
		);
	}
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

// SIGN_IN_REQUIRED, from the refresh or a call: the link broke, which only its user can mend, and
// no attempt again would do for them; the direct chat is theirs alone, so the answer names the
// tenant. UNSUPPORTED from resolve, create or members: the link cannot open the chat; NOT_FOUND
// from resolve or create: Teams does not know the address. A call Teams throttled, or that may pass
// later, goes again (#9): creating a 1:1 again gives the same chat (feasibility study, §8.4, E3,
// and the contract run against Graph of 2026-12-07). Any other failure, a refusal that would come
// again included, is answered as a failure at once.
function handleAdapterFailure(
	call: FailedCall,
	step: 'refresh' | 'resolve' | 'create' | 'members',
	{ email, tenant }: { readonly email: string; readonly tenant: string },
	ids: LogIds
): Opening {
	const reason = `${step} ${call.failure}`;
	if (call.failure === 'SIGN_IN_REQUIRED') {
		return makeAnswered(
			'link_broken',
			{ kind: 'chatLinkBroken', email, tenant },
			{ ...ids, reason }
		);
	}
	const isUnsupported =
		(call.failure === 'UNSUPPORTED' && step !== 'refresh') ||
		(call.failure === 'NOT_FOUND' && (step === 'resolve' || step === 'create'));
	if (isUnsupported) {
		return makeAnswered('unsupported', { kind: 'chatUnsupported', email }, { ...ids, reason });
	}
	if (isTemporary(call.failure)) return makePostponed({ reason, call }, ids);
	return makeAnswered('failed', { kind: 'chatFailed', email }, { ...ids, reason });
}

function handleHomeserverFailure(
	failure: HomeserverFailure,
	step: PortalRoomStep,
	email: string,
	ids: LogIds
): Opening {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? makePostponed({ reason: `${step} failed`, call: null }, failureIds)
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
			notice: opening.notice,
			audience: { kind: 'person', matrixUserId: request.matrixUserId }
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

// Postponed after the wait Teams asked for, or an exponential backoff, and answered as failed once
// past the request's bounds: the user waits for the answer.
async function postpone(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	cause: TemporaryFailure,
	ids: LogIds
): Promise<void> {
	const { reason, call } = cause;
	const { attempts, delayMs } = computeNextAttempt(
		REQUEST_BOUNDS,
		request.attempts,
		request.requestedAt,
		cause,
		MAX_BACKOFF_MS
	);
	if (delayMs === null) {
		await finish(deps, request, {
			kind: 'answered',
			outcome: 'failed',
			notice: { kind: 'chatFailed', email: request.email },
			ids: { ...ids, reason, attempts }
		});
		return;
	}
	await deps.database.db
		.update(chatRequests)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(chatRequests.id, request.id));
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'chat request postponed');
}

function makeAnswered(outcome: ChatRequestOutcome, notice: Notice, ids: LogIds): Opening {
	return { kind: 'answered', outcome, notice, ids };
}

function makePostponed(cause: TemporaryFailure, ids: LogIds): Opening {
	return { kind: 'postponed', cause, ids };
}
