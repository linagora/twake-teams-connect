import { eq, lte, sql } from 'drizzle-orm';

import { makeFailureIds, type HomeserverFailure } from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import {
	isSameTeamsUser,
	type AdapterFailure,
	type AdapterResult,
	type LinkAccess,
	type ResolvedIdentity,
	type TeamsAdapter,
	type TeamsUserType
} from '../../product/port.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { showGhostPhotos, showPortalRoomPhoto } from '../bridging/ghost-photos.js';
import { splitGroupMembers } from '../bridging/member-links.js';
import {
	ensureGroupPortalRoom,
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
import {
	fetchCachedAccess,
	isEditAccessGiven,
	type AccessCache,
	type LinkAccessDeps
} from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen, findPersonSeen } from '../people-seen/people.js';
import { chatRequests } from './schema.js';

export const CHAT_REQUEST_LOCK = 'twake-teams-connect:chat-request-worker';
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

type ChatRequestOutcome =
	'opened' | 'no_room' | 'unsupported' | 'unknown' | 'link_ended' | 'link_broken' | 'failed';

// What became of a request; a postponed one may pass on a later attempt.
type Opening =
	| {
			readonly kind: 'answered';
			readonly outcome: ChatRequestOutcome;
			readonly notice: Notice;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

// What an answer names: the addresses of the request, joined by commas, whether they ask a group
// chat, and the tenant of the link the request goes through.
interface AnswerNames {
	readonly email: string;
	readonly isGroup: boolean;
	readonly tenant: string;
}

// Opens the 1:1 or the group chat of each request through its link, or finds the 1:1 Teams holds,
// and its portal room, which the other member's ghost creates for a 1:1, as for a message they
// write first, and the bridge bot for a group chat, then answers in the bridge bot's direct chat.
// Its logs carry ids only: neither the addresses, nor the chat's id, which reads like an address.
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
	const [email, ...others] = request.emails;
	const named = nameAddresses(request);
	// The link is gone, and its request with it: finish finds nothing left to answer.
	const ended = makeAnswered('link_ended', { kind: 'chatFailed', email: named }, ids);
	if (email === undefined) return ended;
	const [link] = await deps.database.db
		.select({ kind: links.kind, tenantId: links.tenantId })
		.from(links)
		.where(eq(links.id, request.linkId));
	if (link === undefined) return ended;
	const answerNames: AnswerNames = {
		email: named,
		isGroup: others.length > 0,
		tenant: deps.linkNotices.findTenantName(link.tenantId)
	};
	const fresh = await fetchCachedAccess(deps, request.linkId, accesses, ids);
	if (fresh.kind === 'ended') return ended;
	if (fresh.kind === 'failed') {
		// The refresh counted its own 429, where the token endpoint answered.
		const call = makeFailedCall('refreshAccess', fresh);
		return handleAdapterFailure(call, 'refresh', answerNames, ids);
	}
	const { access } = fresh;
	const accountType = link.kind === 'guest' ? 'Guest' : 'Member';
	if (answerNames.isGroup) {
		return openGroupChat(deps, request, { access, accountType, accesses, answerNames }, ids);
	}
	const resolved = await resolveAddress(deps, request.linkId, access, email);
	if (!resolved.ok) {
		return failCall(deps, 'resolveIdentity', resolved, 'resolve', answerNames, ids);
	}
	const opened = await deps.adapter.createChat(access, accountType, resolved.value);
	if (!opened.ok) return failCall(deps, 'createChat', opened, 'create', answerNames, ids);
	const { chatId } = opened.value;
	const listed = await fetchMembersAndSavePeopleSeen(deps, request.linkId, access, chatId);
	if (!listed.ok) return failCall(deps, 'listMembers', listed, 'members', answerNames, ids);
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
			{
				historyState: 'imported',
				sentAt: null,
				editsCross: () => isEditAccessGiven(deps, request.linkId, accesses, ids)
			},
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

// What a group request needs of its link: its access, the type of its account, and what its answers
// name.
interface GroupRequestContext {
	readonly access: LinkAccess;
	readonly accountType: TeamsUserType;
	readonly accesses: AccessCache;
	readonly answerNames: AnswerNames;
}

// Opens the group chat of the request, unless Teams opened it at an earlier attempt, and its portal
// room, which the bridge bot creates with the ghosts of the Teams users without a link and each
// linked internal user invited, as for a message that opens a group's room. The internal user opens
// the chat and writes first, so the room imports no history.
async function openGroupChat(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	{ access, accountType, accesses, answerNames }: GroupRequestContext,
	ids: LogIds
): Promise<Opening> {
	const created =
		request.teamsChatId === null
			? await createGroupChat(deps, request, { access, accountType, answerNames }, ids)
			: ({ kind: 'created', chatId: request.teamsChatId } as const);
	if (created.kind !== 'created') return created;
	const { chatId } = created;
	const listed = await fetchMembersAndSavePeopleSeen(deps, request.linkId, access, chatId);
	if (!listed.ok) return failCall(deps, 'listMembers', listed, 'members', answerNames, ids);
	const { members, topic } = listed.value;
	const group = await splitGroupMembers(deps.database, members);
	const [firstUnlinked] = group.unlinked;
	if (firstUnlinked === undefined) {
		// Linked internal users alone: they talk in Twake Chat already, and no room mirrors the chat.
		// The command knew it before the creation for the people its link saw; this is what it learns
		// only now, and Teams has opened the chat (#429).
		return makeAnswered(
			'no_room',
			{ kind: 'groupChatOpenedNoRoom', emails: answerNames.email },
			{ ...ids, reason: 'no member without a link' }
		);
	}
	const room = await withChatLock(deps.database, chatId, async () => {
		const ensured = await ensureGroupPortalRoom(
			deps,
			{ chatId, topic, ...group },
			firstUnlinked,
			{
				historyState: 'imported',
				sentAt: null,
				editsCross: () => isEditAccessGiven(deps, request.linkId, accesses, ids)
			},
			ids
		);
		if (!ensured.ok) return ensured;
		await saveHistoryImported(deps.database.db, chatId);
		// Each ghost shows its Teams user's photo before they write (#168).
		const source = { linkId: request.linkId, tenantId: access.tenantId, accesses, ids };
		await showGhostPhotos(deps, source, ensured.roomId, group.unlinked);
		return ensured;
	});
	// A room the bridge found encrypted it relays no more (#12).
	if (!room.ok && room.step === 'encrypted') {
		return makeAnswered(
			'unsupported',
			{ kind: 'chatEncrypted', email: answerNames.email },
			{ ...ids, portalRoomId: room.roomId, reason: 'portal room encrypted' }
		);
	}
	if (!room.ok) return handleHomeserverFailure(room.failure, room.step, answerNames.email, ids);
	return makeAnswered(
		'opened',
		{ kind: 'groupChatOpened', emails: answerNames.email },
		{ ...ids, portalRoomId: room.roomId }
	);
}

// A second call may open a second group chat, since Create chat gives an existing chat back for a
// 1:1 only (read 2026-12-24), so the call is made once: an attempt that Teams throttled or that
// never left the bridge took no effect and may go again, while one whose outcome is open, or which
// an error of the bridge's cut short, is answered as unknown and not repeated. The chat's id is
// saved as soon as Teams gives it, so that a later attempt goes on from there.
async function createGroupChat(
	deps: ChatRequestWorkerDeps,
	request: ChatRequest,
	{ access, accountType, answerNames }: Omit<GroupRequestContext, 'accesses'>,
	ids: LogIds
): Promise<Opening | { readonly kind: 'created'; readonly chatId: string }> {
	const people: ResolvedIdentity[] = [];
	for (const email of request.emails) {
		const resolved = await resolveAddress(deps, request.linkId, access, email);
		if (!resolved.ok) {
			return failCall(deps, 'resolveIdentity', resolved, 'resolve', answerNames, ids);
		}
		people.push(resolved.value);
	}
	const opened = await deps.adapter.createGroupChat(access, accountType, people);
	if (!opened.ok) return failCall(deps, 'createGroupChat', opened, 'create', answerNames, ids);
	const { chatId } = opened.value;
	try {
		await deps.database.db
			.update(chatRequests)
			.set({ teamsChatId: chatId })
			.where(eq(chatRequests.id, request.id));
	} catch (error: unknown) {
		// Teams opened the chat and the bridge could not record which: the request is answered, so that
		// no later attempt opens another, unless the database fails again before it is.
		reportError(deps.logger, error, ids, 'group chat not recorded');
		return makeAnswered(
			'unknown',
			{ kind: 'groupChatUnknown', emails: answerNames.email },
			{ ...ids, reason: 'create not recorded' }
		);
	}
	return { kind: 'created', chatId };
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

type AdapterStep = 'refresh' | 'resolve' | 'create' | 'members';

// What a call to Teams that failed makes of its request, the call counted among the throttled when
// Teams throttled it.
function failCall(
	deps: ChatRequestWorkerDeps,
	operation: keyof TeamsAdapter,
	failed: { readonly failure: AdapterFailure; readonly retryAfterMs?: number },
	step: Exclude<AdapterStep, 'refresh'>,
	names: AnswerNames,
	ids: LogIds
): Opening {
	const call = makeFailedCall(operation, failed);
	countRateLimited(deps.metrics, call);
	return handleAdapterFailure(call, step, names, ids);
}

// SIGN_IN_REQUIRED, from the refresh or a call: the link broke, which only its user can mend, and
// no attempt again would do for them; the direct chat is theirs alone, so the answer names the
// tenant. UNSUPPORTED from resolve, create or members: the link cannot open the chat; NOT_FOUND
// from resolve or create: Teams does not know the address. UNKNOWN, from a group chat's creation
// alone: Teams may have opened it, and the bridge does not make the call again. A call Teams
// throttled, or that may pass later, goes again (#9): creating a 1:1 again gives the same chat
// (feasibility study, §8.4, E3, and the contract run against Graph of 2026-12-07). Any other
// failure, a refusal that would come again included, is answered as a failure at once.
function handleAdapterFailure(
	call: FailedCall,
	step: AdapterStep,
	{ email, isGroup, tenant }: AnswerNames,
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
	if (call.failure === 'UNKNOWN' && isGroup) {
		return makeAnswered('unknown', { kind: 'groupChatUnknown', emails: email }, { ...ids, reason });
	}
	const isUnsupported =
		(call.failure === 'UNSUPPORTED' && step !== 'refresh') ||
		(call.failure === 'NOT_FOUND' && (step === 'resolve' || step === 'create'));
	if (isUnsupported) {
		const notice: Notice = isGroup
			? { kind: 'groupChatUnsupported', emails: email }
			: { kind: 'chatUnsupported', email };
		return makeAnswered('unsupported', notice, { ...ids, reason });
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
	if (opening.outcome === 'failed' || opening.outcome === 'unknown') {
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
			notice: { kind: 'chatFailed', email: nameAddresses(request) },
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

// The request's addresses as its answers name them.
function nameAddresses(request: ChatRequest): string {
	return request.emails.join(', ');
}

function makeAnswered(outcome: ChatRequestOutcome, notice: Notice, ids: LogIds): Opening {
	return { kind: 'answered', outcome, notice, ids };
}

function makePostponed(cause: TemporaryFailure, ids: LogIds): Opening {
	return { kind: 'postponed', cause, ids };
}
