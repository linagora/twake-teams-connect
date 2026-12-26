import { and, desc, asc, eq, inArray, isNull, lt, lte, sql } from 'drizzle-orm';

import { makeFailureIds, type HomeserverGateway } from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import { computeNextAttempt } from '../bridging/retry.js';
import { portalRooms } from '../bridging/schema.js';
import { CHAT_REQUEST_LOCK } from '../chat-request/worker.js';
import { queueAdditionByAddress } from '../member-changes/queue.js';
import { QUESTION_LIFETIME_SECONDS } from './command.js';
import { addQuestions, addRequests } from './schema.js';

const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;
// The user waits for the answer, as for a chat request: seven attempts, the last six after 1, 2, 4,
// 8, 16 and 30 seconds, take about a minute, and the request is answered as failed past two minutes.
const MAX_BACKOFF_MS = 30_000;
const REQUEST_BOUNDS = { maxAttempts: 7, maxMs: 2 * 60_000 } as const;

export interface AddRequestWorkerDeps {
	readonly database: DatabaseHandle;
	readonly gateway: Pick<HomeserverGateway, 'fetchJoinedRooms'>;
	readonly logger: Logger;
	readonly stuckAfterMs: number;
	// A notice was queued in the homeserver outbox, or an addition in the member change queue.
	readonly onNoticeQueued: () => void;
	readonly onChangeQueued: () => void;
}

type AddRequest = typeof addRequests.$inferSelect;

// A group the internal user is in: its portal room, its Teams chat, and when the room opened.
interface Group {
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly createdAt: Date;
}

// How a request ended, for its log line.
type Outcome = 'no_group' | 'queued' | 'asked' | 'failed';

// Lists, for each `add` the bridge bot took, the groups its internal user is in, and ends the request
// with what they are: none, and the bot answers so; one, and the addition of the person is queued
// with the member changes of its chat; several, and the bot asks which, keeping the question for the
// number that answers it (docs/decisions.md, 2026-12-26, #436). A group is a group chat's portal
// room, not encrypted, which the internal user has joined, which the homeserver tells in one call
// whatever their number: the bridge records no member of a room. Under the chat request worker's
// lock, so that the workers that call the homeserver for a user take turns. A question that waited
// its time is deleted at each pass, with the address it holds. Its logs carry ids only, never the
// address, nor the Matrix id of the internal user, which holds a name.
export function makeAddRequestWorker(deps: AddRequestWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CHAT_REQUEST_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'add request pass failed',
		runPass: async (isStopping) => {
			await purgeExpiredQuestions(deps);
			await handleDueEntries(
				() => fetchDueRequests(deps),
				(request) => handleRequest(deps, request),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

async function purgeExpiredQuestions(deps: AddRequestWorkerDeps): Promise<void> {
	const expired = await deps.database.db
		.delete(addQuestions)
		.where(
			lt(addQuestions.askedAt, sql`now() - make_interval(secs => ${QUESTION_LIFETIME_SECONDS})`)
		)
		.returning({ roomId: addQuestions.roomId });
	if (expired.length > 0) deps.logger.info({ questions: expired.length }, 'add questions expired');
}

async function fetchDueRequests(deps: AddRequestWorkerDeps): Promise<AddRequest[]> {
	return deps.database.db
		.select()
		.from(addRequests)
		.where(lte(addRequests.nextAttemptAt, sql`now()`))
		.orderBy(addRequests.requestedAt)
		.limit(BATCH_SIZE);
}

async function handleRequest(deps: AddRequestWorkerDeps, request: AddRequest): Promise<void> {
	const ids: LogIds = { requestId: request.id, roomId: request.roomId };
	try {
		const joined = await deps.gateway.fetchJoinedRooms(request.matrixUserId);
		if (!joined.ok) {
			const failureIds = makeFailureIds(joined.failure, ids);
			// A failure for good is the bridge admin's to mend: the homeserver refuses the double-puppeting
			// registration's token, or does not cover the person, which linking asked it to.
			if (joined.failure.kind === 'transient') {
				await postpone(deps, request, 'joined rooms failed', failureIds);
			} else {
				await answer(deps, request, { kind: 'addFailed', email: request.email }, 'failed', {
					...failureIds,
					reason: 'joined rooms refused'
				});
			}
			return;
		}
		const groups = await findGroups(deps.database, joined.value);
		const [only, ...others] = groups;
		if (only === undefined) {
			await answer(deps, request, { kind: 'addNoGroup' }, 'no_group', ids);
		} else if (others.length === 0) {
			await queueAddition(deps, request, only, ids);
		} else {
			await ask(deps, request, groups, ids);
		}
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'add request failed');
		await postpone(deps, request, 'error', ids);
	}
}

// The portal rooms of the group chats among the rooms the internal user is in, that the bridge
// relays: the room opened last first, then by id, so that the order a question shows is the same
// whoever asks, and is the one it keeps.
async function findGroups(
	database: DatabaseHandle,
	joinedRoomIds: readonly string[]
): Promise<Group[]> {
	if (joinedRoomIds.length === 0) return [];
	return database.db
		.select({
			roomId: portalRooms.roomId,
			teamsChatId: portalRooms.teamsChatId,
			createdAt: portalRooms.createdAt
		})
		.from(portalRooms)
		.where(
			and(
				inArray(portalRooms.roomId, [...joinedRoomIds]),
				eq(portalRooms.chatType, 'group'),
				isNull(portalRooms.encryptedAt)
			)
		)
		.orderBy(desc(portalRooms.createdAt), asc(portalRooms.roomId));
}

// Deletes the request and queues its answer, in one transaction, so that a stop between the two
// loses nothing and tells nothing twice.
async function answer(
	deps: AddRequestWorkerDeps,
	request: AddRequest,
	notice: Notice,
	outcome: Outcome,
	ids: LogIds
): Promise<void> {
	const answered = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(addRequests)
			.where(eq(addRequests.id, request.id))
			.returning({ id: addRequests.id });
		if (deleted.length === 0) return false;
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: request.roomId,
			notice,
			audience: { kind: 'person', matrixUserId: request.matrixUserId }
		});
		return true;
	});
	if (!answered) return;
	deps.onNoticeQueued();
	deps.logger[outcome === 'failed' ? 'error' : 'info']({ ...ids, outcome }, 'add request handled');
}

// The internal user is in one group: the addition goes to the chat's queue, where the member change
// worker carries it in the order and at the pace of the chat's changes. The room is read again under
// a lock as the transaction queues the change, so that a room that closes meanwhile fails nothing.
async function queueAddition(
	deps: AddRequestWorkerDeps,
	request: AddRequest,
	group: Group,
	ids: LogIds
): Promise<void> {
	const queued = await deps.database.db.transaction(async (tx) => {
		const [room] = await tx
			.select({ roomId: portalRooms.roomId, teamsChatId: portalRooms.teamsChatId })
			.from(portalRooms)
			.where(
				and(
					eq(portalRooms.roomId, group.roomId),
					eq(portalRooms.chatType, 'group'),
					isNull(portalRooms.encryptedAt)
				)
			)
			.for('share');
		if (room === undefined) return 'closed';
		const deleted = await tx
			.delete(addRequests)
			.where(eq(addRequests.id, request.id))
			.returning({ id: addRequests.id });
		if (deleted.length === 0) return 'ended';
		await queueAdditionByAddress(tx, {
			eventId: request.eventId,
			roomId: room.roomId,
			teamsChatId: room.teamsChatId,
			matrixUserId: request.matrixUserId,
			email: request.email,
			answerRoomId: request.roomId
		});
		return 'queued';
	});
	if (queued === 'closed') {
		await postpone(deps, request, 'group closed', ids);
		return;
	}
	if (queued === 'queued') {
		deps.onChangeQueued();
		deps.logger.info({ ...ids, outcome: 'queued' satisfies Outcome }, 'add request handled');
	}
}

// The internal user is in several groups: the question is kept with the rooms in the order it shows
// them, replacing the last one of the direct chat, and its notice is queued in the same transaction,
// so that no question waits that its person never read, nor is read that no number answers.
async function ask(
	deps: AddRequestWorkerDeps,
	request: AddRequest,
	groups: readonly Group[],
	ids: LogIds
): Promise<void> {
	const asked = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(addRequests)
			.where(eq(addRequests.id, request.id))
			.returning({ id: addRequests.id });
		if (deleted.length === 0) return false;
		const rooms = groups.map(({ roomId }) => roomId);
		await tx
			.insert(addQuestions)
			.values({
				roomId: request.roomId,
				matrixUserId: request.matrixUserId,
				email: request.email,
				rooms
			})
			.onConflictDoUpdate({
				target: addQuestions.roomId,
				set: {
					matrixUserId: request.matrixUserId,
					email: request.email,
					rooms,
					askedAt: sql`now()`
				}
			});
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: request.roomId,
			notice: {
				kind: 'addWhichGroup',
				email: request.email,
				groups: groups.map(({ roomId, createdAt }) => ({ roomId, openedAt: createdAt }))
			},
			audience: { kind: 'person', matrixUserId: request.matrixUserId }
		});
		return true;
	});
	if (!asked) return;
	deps.onNoticeQueued();
	deps.logger.info(
		{ ...ids, outcome: 'asked' satisfies Outcome, groups: groups.length },
		'add request handled'
	);
}

// Postponed after an exponential backoff, and answered as failed once past the request's bounds: the
// user waits for the answer.
async function postpone(
	deps: AddRequestWorkerDeps,
	request: AddRequest,
	reason: string,
	ids: LogIds
): Promise<void> {
	const { attempts, delayMs } = computeNextAttempt(
		REQUEST_BOUNDS,
		request.attempts,
		request.requestedAt,
		{ reason, call: null },
		MAX_BACKOFF_MS
	);
	if (delayMs === null) {
		await answer(deps, request, { kind: 'addFailed', email: request.email }, 'failed', {
			...ids,
			reason,
			attempts
		});
		return;
	}
	await deps.database.db
		.update(addRequests)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(addRequests.id, request.id));
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'add request postponed');
}
