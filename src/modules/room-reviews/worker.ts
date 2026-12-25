import { eq, lte, sql } from 'drizzle-orm';

import type { RoomMembership } from '../../homeserver/gateway.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { fetchPortalRoom } from '../bridging/portal-room.js';
import { countRetry, computeUnboundedDelayMs, type TemporaryFailure } from '../bridging/retry.js';
import { reviewPortalRoom, type RoomReview, type RoomReviewDeps } from '../bridging/room-review.js';
import { CHAT_REQUEST_LOCK } from '../chat-request/worker.js';
import type { AccessCache } from '../link/access.js';
import { roomReviews } from './schema.js';

const BATCH_SIZE = 20;
const POLL_INTERVAL_MS = 1_000;

export interface RoomReviewWorkerDeps extends RoomReviewDeps {
	readonly stuckAfterMs: number;
	// How long after its queuing a review that fails for now is still tried again, as the homeserver
	// outbox's calls are.
	readonly retryMs: number;
	readonly onNoticeQueued: () => void;
}

type QueuedReview = typeof roomReviews.$inferSelect;

// What came of a queued review: done, with why and, for a room it reviewed, how, and which room it
// was, if the chat had one; or postponed.
type Outcome =
	| {
			readonly kind: 'done';
			readonly reason: string;
			readonly review: RoomReview | null;
			readonly roomId: string | null;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure };

// Reviews the portal rooms that the links which ended or started, or that Teams refused a read,
// may reach (#17), each under its chat's lock, as the inbox worker handles a chat: a room whose
// members list the internal user whose link ended, or hold the ghost of the account a link gave,
// or whose chat a link was refused the read of, is followed or closed (reviewPortalRoom), and any
// other is left alone. A failure of the homeserver or of Teams
// that may pass later puts the review off, with a backoff, until it was queued as long ago as the
// homeserver outbox keeps trying, so that a stop of the bridge or of either loses none. Its logs
// carry ids only, never a Matrix id, which holds a Teams user id. Its pass takes the chat request
// worker's lock, as the member change worker's does, so that they take turns and the connections the
// locks hold stay at fourteen (architecture.md, Sending).
export function makeRoomReviewWorker(deps: RoomReviewWorkerDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: CHAT_REQUEST_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'room review pass failed',
		runPass: async (isStopping) => {
			const accesses: AccessCache = new Map();
			await handleDueEntries(
				() => fetchDueReviews(deps),
				(queued) => handleReview(deps, queued, accesses),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
}

async function fetchDueReviews(deps: RoomReviewWorkerDeps): Promise<QueuedReview[]> {
	return deps.database.db
		.select()
		.from(roomReviews)
		.where(lte(roomReviews.nextAttemptAt, sql`now()`))
		.orderBy(roomReviews.id)
		.limit(BATCH_SIZE);
}

async function handleReview(
	deps: RoomReviewWorkerDeps,
	queued: QueuedReview,
	accesses: AccessCache
): Promise<void> {
	const ids: LogIds = { reviewId: queued.id };
	try {
		const outcome = await carryOut(deps, queued, accesses, ids);
		if (outcome.kind === 'postponed') {
			await postpone(deps, queued, outcome.cause, ids);
			return;
		}
		await deps.database.db.delete(roomReviews).where(eq(roomReviews.id, queued.id));
		logReview(deps, outcome, ids);
		if (outcome.review?.kind === 'closed') deps.onNoticeQueued();
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'room review failed');
		await postpone(deps, queued, { reason: 'error', call: null }, ids);
	}
}

// The room, if it is still one the bridge opened and its members concern the link: the review asks
// the homeserver, and costs the other rooms of a pass only that read.
async function carryOut(
	deps: RoomReviewWorkerDeps,
	queued: QueuedReview,
	accesses: AccessCache,
	ids: LogIds
): Promise<Outcome> {
	const room = await fetchPortalRoom(deps.database, queued.teamsChatId);
	if (room === null || room.isEncrypted) {
		return { kind: 'done', reason: 'no room', review: null, roomId: null };
	}
	const { roomId } = room;
	const roomIds = { ...ids, roomId };
	const listed = await deps.gateway.listRoomMembers(roomId);
	if (!listed.ok) {
		if (listed.failure.kind === 'transient') {
			return { kind: 'postponed', cause: { reason: 'room members failed', call: null } };
		}
		return { kind: 'done', reason: 'room members not read', review: null, roomId };
	}
	const reason = findReasonToLeaveAlone(deps, listed.value, queued);
	if (reason !== null) return { kind: 'done', reason, review: null, roomId };
	const endedUserId = queued.kind === 'link_ended' ? queued.matrixUserId : null;
	const isRefusalEvidence = queued.kind !== 'read_refused';
	// The row of a review that is done goes under the chat's lock, before the notification of a read
	// Teams refused is handled: it takes the same lock, and queues no second review while one waits.
	// Handled before the review's listing of the chat's members, the refusal is covered by it; handled
	// after the row went, it queues its own; between the listing and the deletion it would be lost,
	// as the removal of a second linked member that the listing still showed.
	const review = await withChatLock(deps.database, queued.teamsChatId, async () => {
		const reviewed = await reviewPortalRoom(
			deps,
			{ roomId, teamsChatId: queued.teamsChatId, endedUserId, isRefusalEvidence },
			accesses,
			roomIds
		);
		if (reviewed.kind !== 'postponed') {
			await deps.database.db.delete(roomReviews).where(eq(roomReviews.id, queued.id));
		}
		return reviewed;
	});
	return review.kind === 'postponed'
		? { kind: 'postponed', cause: review.cause }
		: { kind: 'done', reason: 'reviewed', review, roomId };
}

// Why the room is left alone, or null when the review concerns it. For a link that ended, the room's
// members list the user, whatever their membership: one who left the room by themselves may have
// been the last whose link read its chat, which closes it once their link ends. For a link that
// started, the room holds the ghost of the Teams account the link gave, joined or invited, which
// the user takes the place of, or the user, still invited. For a read Teams refused, the room is
// the chat's whoever it holds, since the link that was refused may have been the last to read it.
function findReasonToLeaveAlone(
	deps: RoomReviewWorkerDeps,
	members: readonly RoomMembership[],
	queued: QueuedReview
): string | null {
	if (queued.kind === 'read_refused') return null;
	if (queued.kind === 'link_ended') {
		return members.some((member) => member.userId === queued.matrixUserId)
			? null
			: 'user never in the room';
	}
	if (queued.teamsUserId === null) return 'no Teams account';
	const ghostUserId = deps.ghosts.makeGhostUserId(queued.teamsUserId);
	// The ghost may have left already when a failure kept the review from joining the user in their
	// name, which a group's next message does and a 1:1's, with no message to cross, never would.
	const isConcerned = members.some(
		({ userId, membership }) =>
			(userId === ghostUserId && (membership === 'join' || membership === 'invite')) ||
			(userId === queued.matrixUserId && membership === 'invite')
	);
	return isConcerned ? null : 'ghost not in the room';
}

function logReview(
	deps: RoomReviewWorkerDeps,
	outcome: Extract<Outcome, { kind: 'done' }>,
	reviewIds: LogIds
): void {
	const { review } = outcome;
	const ids = outcome.roomId === null ? reviewIds : { ...reviewIds, roomId: outcome.roomId };
	if (review === null) {
		deps.logger.info({ ...ids, reason: outcome.reason }, 'room review done');
		return;
	}
	switch (review.kind) {
		case 'followed':
			deps.logger.info(
				{ ...ids, outcome: review.kind, ...review.followed },
				'portal room reviewed'
			);
			return;
		case 'closed':
		case 'kept':
			deps.logger.info(
				{ ...ids, outcome: review.kind, removed: review.removed },
				'portal room reviewed'
			);
			return;
		case 'unreadable':
			deps.logger.warn(
				{
					...ids,
					status: review.failure.status ?? 'none',
					errcode: review.failure.errcode ?? 'none'
				},
				'portal room members not read'
			);
			return;
		case 'gone':
		case 'postponed':
			deps.logger.info({ ...ids, outcome: review.kind }, 'portal room reviewed');
			return;
	}
}

// Put off after the wait Teams asked for, or an exponential backoff, until the review was queued as
// long ago as the outbox keeps trying a call, past which it is given up, logged as an error: the
// room stays as it was, and a change of its chat's members follows it again.
async function postpone(
	deps: RoomReviewWorkerDeps,
	queued: QueuedReview,
	cause: TemporaryFailure,
	ids: LogIds
): Promise<void> {
	const { reason, call } = cause;
	const attempts = queued.attempts + 1;
	if (Date.now() - queued.queuedAt.getTime() >= deps.retryMs) {
		await deps.database.db.delete(roomReviews).where(eq(roomReviews.id, queued.id));
		deps.logger.error({ ...ids, reason, attempts }, 'room review given up');
		return;
	}
	const delayMs = computeUnboundedDelayMs(queued.attempts, cause);
	await deps.database.db
		.update(roomReviews)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(roomReviews.id, queued.id));
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'room review postponed');
}
