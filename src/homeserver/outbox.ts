import { eq, lte, sql } from 'drizzle-orm';

import type { Language } from '../i18n/languages.js';
import type { DatabaseHandle, DatabaseTransaction } from '../infra/db.js';
import type { Logger } from '../infra/logger.js';
import type { Metrics } from '../infra/metrics.js';
import {
	computeBackoffMs,
	handleDueEntries,
	makePassDeadline,
	makeWorker,
	type Worker
} from '../infra/worker.js';
import {
	findNoticeMessages,
	findNoticeRooms,
	parseNotice,
	renderNotice,
	type MessageBodies,
	type Notice,
	type NoticeAudience,
	type RoomNames
} from '../notices.js';
import type { HomeserverCallResult, HomeserverGateway, HomeserverResult } from './gateway.js';
import { fetchMessageText } from './message-text.js';
import { homeserverOutbox } from './schema.js';

const RELAY_LOCK = 'twake-teams-connect:homeserver-outbox';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;

// A notice may answer an event of its room, as a reply to it. It says whom it speaks to, so that
// none goes out in the wrong language for want of anyone having said.
export type HomeserverAction =
	| { readonly kind: 'join'; readonly roomId: string }
	| { readonly kind: 'leave'; readonly roomId: string }
	| {
			readonly kind: 'notice';
			readonly roomId: string;
			readonly notice: Notice;
			readonly audience: NoticeAudience;
			readonly inReplyTo?: string;
	  }
	// A notice in a room that the database does not hold: the bridge bot posts it only where the
	// room's state shows a portal room of this bridge, and says nothing in another.
	| {
			readonly kind: 'portalRoomNotice';
			readonly roomId: string;
			readonly notice: Notice;
			readonly audience: NoticeAudience;
			readonly inReplyTo: string;
	  }
	| {
			readonly kind: 'revokeInvite';
			readonly roomId: string;
			readonly invitee: string;
			// What the bridge bot says once the invite is revoked, and to whom, where it is not the
			// room's own notice (#12).
			readonly explanation?: Explanation;
	  }
	| { readonly kind: 'declineInvite'; readonly roomId: string; readonly invitee: string }
	// Every ghost in the room, joined or invited, leaves it (#318).
	| { readonly kind: 'leaveGhosts'; readonly roomId: string }
	// The room's creator takes a person out of the room, invited or joined, as it revokes an invite
	// and without a notice, for an internal user whose link ended (#17).
	| { readonly kind: 'removeFromRoom'; readonly roomId: string; readonly person: string };

interface Explanation {
	readonly notice: Notice;
	readonly audience: NoticeAudience;
}

type OutboxRow = typeof homeserverOutbox.$inferSelect;

// The notice an action has the bridge bot post, and to whom, if it has one.
function findNoticeOf(action: HomeserverAction): Explanation | null {
	if (action.kind === 'notice' || action.kind === 'portalRoomNotice') return action;
	return action.kind === 'revokeInvite' ? (action.explanation ?? null) : null;
}

// Written in the database transaction that applies a homeserver transaction, with its id.
export async function enqueueHomeserverAction(
	tx: DatabaseTransaction,
	action: HomeserverAction
): Promise<void> {
	const said = findNoticeOf(action);
	await tx.insert(homeserverOutbox).values({
		kind: action.kind,
		roomId: action.roomId,
		notice: said?.notice ?? null,
		noticeFor: said?.audience.kind === 'person' ? said.audience.matrixUserId : null,
		inReplyTo: 'inReplyTo' in action ? (action.inReplyTo ?? null) : null,
		invitee: findInviteeOf(action)
	});
}

// The person a call concerns, which the row keeps in its invitee column.
function findInviteeOf(action: HomeserverAction): string | null {
	switch (action.kind) {
		case 'revokeInvite':
		case 'declineInvite':
			return action.invitee;
		case 'removeFromRoom':
			return action.person;
		case 'join':
		case 'leave':
		case 'notice':
		case 'portalRoomNotice':
		case 'leaveGhosts':
			return null;
	}
}

// A portal room that closes: the bridge bot says so to the whole room, the people who must leave
// it are taken out, then its ghosts leave, then its bot, which reads the ghosts while it is in the
// room (#17, #318). The relay runs a room's calls in the order they were queued, so that the notice
// comes before anyone leaves, and the bot leaves last.
export async function enqueueRoomClosing(
	tx: DatabaseTransaction,
	room: {
		readonly roomId: string;
		readonly notice: Notice;
		readonly removed: readonly string[];
	}
): Promise<void> {
	const { roomId } = room;
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId,
		notice: room.notice,
		audience: { kind: 'room' }
	});
	for (const person of room.removed) {
		await enqueueHomeserverAction(tx, { kind: 'removeFromRoom', roomId, person });
	}
	await enqueueHomeserverAction(tx, { kind: 'leaveGhosts', roomId });
	await enqueueHomeserverAction(tx, { kind: 'leave', roomId });
}

export interface OutboxRelayDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly logger: Logger;
	readonly metrics: Metrics;
	// A row holds the notice and not its text, which the relay renders when it sends, in the language
	// the audience reads then: a notice that waits across a change of language, the bridge's or a
	// person's, goes out in the new one.
	readonly fetchNoticeLanguage: (audience: NoticeAudience) => Promise<Language>;
	readonly stuckAfterMs: number;
	// How long after its queuing a call that fails for now is still tried again.
	readonly retryMs: number;
}

// Runs each room's calls in id order, so that a room's join comes before its notices. A call that
// fails for now holds back the later calls of its room, and those alone: the other rooms' calls go
// on (#210). Once it was queued longer than the retry time, its next such failure gives it up,
// which lets its room's next call go. Every call can run twice: joins and leaves are idempotent, a
// notice keeps its Matrix transaction id, and a revocation calls nothing for an invitee already out
// of the room.
export function makeHomeserverOutboxRelay(deps: OutboxRelayDeps): Worker {
	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: RELAY_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'homeserver outbox pass failed',
		runPass: (isStopping) => relay(deps, isStopping)
	});
}

async function relay(deps: OutboxRelayDeps, isStopping: () => boolean): Promise<void> {
	const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
	await handleDueEntries(
		() => fetchDueRoomHeads(deps.database),
		(row) => perform(deps, row),
		isOver
	);
	deps.metrics.homeserverOutboxPending.set(await countPendingCalls(deps.database));
}

// The calls waiting in the outbox, which the platform reads too, before it stops a bridge it
// deletes: the notices and the leaves its last start queued wait there.
export async function countPendingCalls(database: DatabaseHandle): Promise<number> {
	const [pending] = await database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(homeserverOutbox)
		.where(eq(homeserverOutbox.state, 'pending'));
	return pending?.count ?? 0;
}

// The first waiting call of each room, when its next attempt is due, the one due the longest
// first: a room with many waiting calls takes no more of a batch than any other, and a call that
// failed comes back behind those that came due meanwhile, so that rooms whose calls get no answer
// never keep another room's call from a pass.
async function fetchDueRoomHeads(database: DatabaseHandle): Promise<OutboxRow[]> {
	const { db } = database;
	const heads = db
		.selectDistinctOn([homeserverOutbox.roomId])
		.from(homeserverOutbox)
		.where(eq(homeserverOutbox.state, 'pending'))
		.orderBy(homeserverOutbox.roomId, homeserverOutbox.id)
		.as('heads');
	return db
		.select()
		.from(heads)
		.where(lte(heads.nextAttemptAt, sql`now()`))
		.orderBy(heads.nextAttemptAt, heads.id)
		.limit(BATCH_SIZE);
}

async function perform(deps: OutboxRelayDeps, row: OutboxRow): Promise<void> {
	const { logger, metrics } = deps;
	const ids = { outboxId: row.id, roomId: row.roomId, kind: row.kind };
	const result = await call(deps, row);
	if (result === null) {
		await finish(deps.database, row.id, 'failed');
		logger.error(ids, 'homeserver outbox entry unreadable');
		return;
	}
	if (result.ok) {
		await finish(deps.database, row.id, 'done');
		metrics.homeserverActions.inc({ kind: row.kind, outcome: 'done' });
		logger.info(ids, 'homeserver call done');
		return;
	}
	const failure = { status: result.failure.status, errcode: result.failure.errcode };
	if (result.failure.kind === 'permanent') {
		await finish(deps.database, row.id, 'failed');
		metrics.homeserverActions.inc({ kind: row.kind, outcome: 'failed' });
		logger.warn({ ...ids, ...failure }, 'homeserver call refused');
		return;
	}
	const attempts = row.attempts + 1;
	if (Date.now() - row.createdAt.getTime() >= deps.retryMs) {
		await finish(deps.database, row.id, 'failed');
		metrics.homeserverActions.inc({ kind: row.kind, outcome: 'given_up' });
		logger.warn({ ...ids, ...failure, attempts }, 'homeserver call given up');
		return;
	}
	const delayMs = computeBackoffMs(row.attempts, MAX_BACKOFF_MS);
	await deps.database.db
		.update(homeserverOutbox)
		.set({ attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(eq(homeserverOutbox.id, row.id));
	metrics.homeserverActions.inc({ kind: row.kind, outcome: 'retried' });
	logger.warn({ ...ids, ...failure, attempts, delayMs }, 'homeserver call retried');
}

type CallDeps = Pick<OutboxRelayDeps, 'gateway' | 'fetchNoticeLanguage'>;

async function call(deps: CallDeps, row: OutboxRow): Promise<HomeserverCallResult | null> {
	const { gateway, fetchNoticeLanguage } = deps;
	switch (row.kind) {
		case 'join':
			return gateway.joinRoom(row.roomId);
		case 'leave':
			return gateway.leaveRoom(row.roomId);
		case 'notice':
			return postNotice(deps, row);
		case 'portalRoomNotice': {
			const portalRoom = await gateway.isInPortalRoom(row.roomId);
			if (!portalRoom.ok) return portalRoom;
			return portalRoom.value ? postNotice(deps, row) : { ok: true };
		}
		case 'revokeInvite': {
			if (row.invitee === null) return null;
			// The bridge bot says the invite is revoked once it is, and never over an invite that stands.
			const revoked = await gateway.takeOutOfRoom(row.roomId, row.invitee);
			if (!revoked.ok) return revoked;
			// A revocation queued without an explanation says what the room's own notice does.
			const notice = parseNotice(row.notice) ?? { kind: 'inviteRevoked' };
			const language = await fetchNoticeLanguage(readAudience(row));
			return gateway.sendNotice(
				row.roomId,
				renderNotice(notice, language),
				row.matrixTransactionId,
				null,
				null
			);
		}
		case 'declineInvite':
			return row.invitee === null ? null : gateway.leaveRoomAsGhost(row.invitee, row.roomId);
		case 'leaveGhosts':
			return leaveGhosts(gateway, row.roomId);
		case 'removeFromRoom':
			return row.invitee === null ? null : gateway.takeOutOfRoom(row.roomId, row.invitee);
	}
}

async function postNotice(
	{ gateway, fetchNoticeLanguage }: CallDeps,
	row: OutboxRow
): Promise<HomeserverCallResult | null> {
	const notice = parseNotice(row.notice);
	if (notice === null) return null;
	const names = await fetchRoomNames(gateway, findNoticeRooms(notice));
	if (!names.ok) return names;
	const bodies = await fetchMessageBodies(gateway, row.roomId, findNoticeMessages(notice));
	if (!bodies.ok) return bodies;
	const language = await fetchNoticeLanguage(readAudience(row));
	return gateway.sendNotice(
		row.roomId,
		renderNotice(notice, language, names.value, bodies.value),
		row.matrixTransactionId,
		row.inReplyTo,
		null
	);
}

// How many rooms' names are read at once: a notice that lists the groups of a person who is in
// hundreds takes a few round trips and not hundreds (#436).
const ROOM_NAMES_AT_ONCE = 10;

// The names of the rooms a notice names by their ids, read as the bridge bot just before the notice
// is rendered, and never kept: they hold Teams users' display names. A room whose name cannot be read
// for good, as one the bot left, goes without a name and the text says so; a failure that may pass
// fails the call, which the relay makes again.
async function fetchRoomNames(
	gateway: Pick<HomeserverGateway, 'fetchRoomName'>,
	roomIds: readonly string[]
): Promise<HomeserverResult<RoomNames>> {
	const names = new Map<string, string | null>();
	for (let start = 0; start < roomIds.length; start += ROOM_NAMES_AT_ONCE) {
		const batch = roomIds.slice(start, start + ROOM_NAMES_AT_ONCE);
		const reads = await Promise.all(
			batch.map(async (roomId) => ({ roomId, read: await gateway.fetchRoomName(roomId) }))
		);
		for (const { roomId, read } of reads) {
			if (read.ok) names.set(roomId, read.value);
			else if (read.failure.kind === 'transient') return read;
			else names.set(roomId, null);
		}
	}
	return { ok: true, value: names };
}

// The bodies of the messages of its own room that a notice shows, read as the names are: a message
// that holds no text any more, or that the homeserver refuses for good, has none.
async function fetchMessageBodies(
	gateway: Pick<HomeserverGateway, 'fetchEvent'>,
	roomId: string,
	eventIds: readonly string[]
): Promise<HomeserverResult<MessageBodies>> {
	const bodies = new Map<string, string | null>();
	for (const eventId of eventIds) {
		const body = await fetchMessageText(gateway, roomId, eventId);
		if (!body.ok) return body;
		bodies.set(eventId, body.value);
	}
	return { ok: true, value: bodies };
}

// A notice queued before its audience was kept has none, and speaks to the room.
function readAudience(row: OutboxRow): NoticeAudience {
	return row.noticeFor === null
		? { kind: 'room' }
		: { kind: 'person', matrixUserId: row.noticeFor };
}

// Each ghost the room's members list shows, joined or invited, leaves the room. The bridge bot
// reads the list while it is in the room, so that its own leave is the room's last call. A ghost
// the homeserver refuses for good does not keep the others in: the call goes through them all, and
// answers the last refusal; a failure for now ends the call, which runs again from the list.
async function leaveGhosts(
	gateway: HomeserverGateway,
	roomId: string
): Promise<HomeserverCallResult> {
	const listed = await gateway.listRoomMembers(roomId);
	if (!listed.ok) return listed;
	let answer: HomeserverCallResult = { ok: true };
	for (const { userId, membership } of listed.value) {
		const isGhost = gateway.isBridgeUser(userId) && userId !== gateway.botUserId;
		if (!isGhost || (membership !== 'join' && membership !== 'invite')) continue;
		const left = await gateway.leaveRoomAsGhost(userId, roomId);
		if (left.ok) continue;
		if (left.failure.kind === 'transient') return left;
		answer = left;
	}
	return answer;
}

// A finished call keeps no parameters: a sign-in URL, an email address, an invitee or the person a
// notice speaks to stays in the database only while its call waits.
async function finish(
	database: DatabaseHandle,
	id: number,
	state: 'done' | 'failed'
): Promise<void> {
	await database.db
		.update(homeserverOutbox)
		.set({ state, finishedAt: new Date(), notice: null, noticeFor: null, invitee: null })
		.where(eq(homeserverOutbox.id, id));
}
