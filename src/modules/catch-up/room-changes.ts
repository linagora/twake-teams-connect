import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { LinkAccess, Period } from '../../product/port.js';
import { findOldestShownMessage } from '../bridging/message-map.js';
import {
	countRateLimited,
	isTemporary,
	makeFailedCall,
	type FailedCall
} from '../bridging/retry.js';
import { portalRooms } from '../bridging/schema.js';
import { refreshLinkAccess, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { computeNextStart, keepLink, saveChanges } from './changes.js';
import { catchUps } from './schema.js';

// How long the reads of the portal rooms wait after a call that stopped them, when Teams named no
// wait: nothing is lost meanwhile, since each room keeps where its own reading stopped.
const RETRY_MS = 10 * 60_000;

// Graph lets anyone read a chat's messages once a second, and "approximately 83 percent" of that over a
// longer window (feasibility study, §4.10): a chat's oldest message is read that long after its changes.
const CHAT_READ_INTERVAL_MS = 1_250;

// How long a portal room has shown a message before the daily reading reads it again: it was served
// when it came, less than a reading ago.
const OLDEST_MESSAGE_AGE_MS = 24 * 60 * 60_000;

export interface RoomChangesDeps extends LinkAccessDeps {
	readonly onStored: () => void;
}

// A link whose last reconciliation, which started at reconciledAt, left it portal rooms to read.
interface LinkWithRooms {
	readonly linkId: string;
	readonly linkedAt: Date;
	readonly reconciledAt: Date;
	readonly roomsToRead: readonly string[];
}

// The portal room of a chat to read, and the moment from which the chat's changes are yet to read.
interface RoomToRead {
	readonly roomId: string;
	readonly since: Date;
}

// What stopped the reads: a call that failed, or an error of the bridge's.
interface Stop {
	readonly call: FailedCall | null;
}

// What the read of a portal room's oldest message brought: whether there was one to read that Teams
// answered for, and whether Teams no longer serves it, or serves it as deleted.
interface OldestMessageRead {
	readonly oldestRead: number;
	readonly oldestGone: number;
}

// What the read of a chat's changes brought: the messages that Teams listed as modified since the last
// one, those of them that it listed as deleted, and the changes stored for the inbox worker.
interface ChangesRead {
	readonly modified: number;
	readonly deleted: number;
	readonly changes: number;
}

// What the read of a portal room brought: its chat's changes, and its oldest message.
type RoomRead = ChangesRead & OldestMessageRead;

const NO_CHANGES_READ: ChangesRead = { modified: 0, deleted: 0, changes: 0 };

const NO_OLDEST_READ: OldestMessageRead = { oldestRead: 0, oldestGone: 0 };

const NOTHING_READ: RoomRead = { ...NO_CHANGES_READ, ...NO_OLDEST_READ };

// Among the chats a link's reconciliation listed, those whose portal room no reconciliation read since
// the link's last one: a group's room, which every link in the group lists, is read once a day through
// one of them. Nothing of a chat whose room the bridge found encrypted crosses (#12).
export async function findRoomsToRead(
	tx: DatabaseTransaction,
	chatIds: readonly string[],
	lastReconciledAt: Date
): Promise<string[]> {
	if (chatIds.length === 0) return [];
	const rooms = await tx
		.select({ teamsChatId: portalRooms.teamsChatId })
		.from(portalRooms)
		.where(
			and(
				inArray(portalRooms.teamsChatId, [...chatIds]),
				isNull(portalRooms.encryptedAt),
				or(
					isNull(portalRooms.changesReadUntil),
					lte(portalRooms.changesReadUntil, lastReconciledAt)
				)
			)
		);
	return rooms.map(({ teamsChatId }) => teamsChatId);
}

// Reads what changed in the chat of each portal room that a reconciliation left to read, however long
// ago the chat's last message came. An edit or a deletion whose notification Graph never sent brings
// its chat no new message, so that the catch-up, which reads the chats with one, passes it by: a
// message deleted in Teams would stay in Twake Chat. Each room keeps the moment up to which its
// changes were read: a chat that Teams fails to list today is read tomorrow from there, and holds back
// no other. The function that this one makes reads the rooms of one link, and tells whether it may be
// called again at once: neither once no room is left, nor while a call that Teams throttled waits.
export function makeRoomChangesReader(
	deps: RoomChangesDeps
): (isOver: () => boolean) => Promise<boolean> {
	let resumesAt = 0;
	return async (isOver) => {
		if (Date.now() < resumesAt) return false;
		const link = await fetchLinkWithRooms(deps);
		if (link === null) return false;
		const stop = await readRooms(deps, link, isOver);
		if (stop === null) return true;
		const { call } = stop;
		if (call !== null) countRateLimited(deps.metrics, call);
		const delayMs = call?.retryAfterMs ?? RETRY_MS;
		resumesAt = Date.now() + delayMs;
		const failure = call === null ? 'error' : `${call.operation} ${call.failure}`;
		deps.logger.warn({ linkId: link.linkId, failure, delayMs }, 'reads of portal rooms postponed');
		return false;
	};
}

// Any link with rooms to read, in no order: one whose calls keep failing then holds back no other. A
// broken link's rooms wait for its relink.
async function fetchLinkWithRooms(deps: RoomChangesDeps): Promise<LinkWithRooms | null> {
	const [link] = await deps.database.db
		.select({
			linkId: links.id,
			linkedAt: links.linkedAt,
			reconciledAt: catchUps.reconciledAt,
			roomsToRead: catchUps.roomsToRead
		})
		.from(catchUps)
		.innerJoin(links, eq(links.id, catchUps.linkId))
		.where(and(sql`cardinality(${catchUps.roomsToRead}) > 0`, isNull(links.brokenAt)))
		.orderBy(sql`random()`)
		.limit(1);
	return link ?? null;
}

// Null once the link's rooms are read, once it ended, or once the pass is over, which leaves the rooms
// yet to read to the next one.
async function readRooms(
	deps: RoomChangesDeps,
	link: LinkWithRooms,
	isOver: () => boolean
): Promise<Stop | null> {
	const ids: LogIds = { linkId: link.linkId };
	const reads: RoomRead[] = [];
	try {
		const fresh = await refreshLinkAccess(deps, link.linkId, ids);
		if (fresh.kind === 'ended') return null;
		if (fresh.kind === 'failed') return { call: makeFailedCall('refreshAccess', fresh) };
		for (const chatId of link.roomsToRead) {
			if (isOver()) return null;
			const read = await readRoom(deps, link, fresh.access, chatId);
			if ('failure' in read) return { call: read };
			reads.push(read);
		}
		return null;
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'read of portal rooms failed');
		return { call: null };
	} finally {
		if (reads.length > 0) {
			deps.logger.info({ ...ids, rooms: reads.length, ...sumReads(reads) }, 'portal rooms read');
		}
	}
}

function sumReads(reads: readonly RoomRead[]): RoomRead {
	return reads.reduce(
		(sum, read) => ({
			modified: sum.modified + read.modified,
			deleted: sum.deleted + read.deleted,
			changes: sum.changes + read.changes,
			oldestRead: sum.oldestRead + read.oldestRead,
			oldestGone: sum.oldestGone + read.oldestGone
		}),
		NOTHING_READ
	);
}

// Reads what changed in the chat, then the oldest message of its portal room, whichever read took the
// changes. A room that closed or was found encrypted since is struck off as it is. Gives back a call
// that Teams throttled, or whose access token Microsoft refused, which leaves the room to read, or, for
// its oldest message, waits for the next day.
async function readRoom(
	deps: RoomChangesDeps,
	link: LinkWithRooms,
	access: LinkAccess,
	chatId: string
): Promise<RoomRead | FailedCall> {
	const room = await fetchRoom(deps, chatId);
	if (room === null) {
		await deps.database.db.transaction((tx) => strikeOff(tx, link.linkId, chatId));
		return NOTHING_READ;
	}
	const changes = await readChanges(deps, link, access, chatId, room);
	if (changes === null) return NOTHING_READ;
	if ('failure' in changes) return changes;
	const ids: LogIds = { linkId: link.linkId, roomId: room.roomId };
	const oldest = await readOldestMessage(deps, access, chatId, ids);
	return 'failure' in oldest ? oldest : { ...changes, ...oldest };
}

// Stores what changed in the chat since the room's last read, up to the link's reconciliation, and
// strikes the room off the link's in the same transaction. A room that another read took so far since,
// as the catch-up of a chat with a new message, is struck off as it is. Null for a chat Teams does not
// list, which is struck off too, and counted.
async function readChanges(
	deps: RoomChangesDeps,
	{ linkId, linkedAt, reconciledAt }: LinkWithRooms,
	access: LinkAccess,
	chatId: string,
	{ roomId, since }: RoomToRead
): Promise<ChangesRead | FailedCall | null> {
	if (since >= computeNextStart(reconciledAt)) {
		await deps.database.db.transaction((tx) => strikeOff(tx, linkId, chatId));
		return NO_CHANGES_READ;
	}
	const period: Period = { after: since, before: reconciledAt };
	const listed = await deps.adapter.listMessagesModified(access, chatId, period);
	if (!listed.ok) {
		const call = makeFailedCall('listMessagesModified', listed);
		if (call.failure === 'RATE_LIMITED' || call.failure === 'SIGN_IN_REQUIRED') return call;
		await deps.database.db.transaction((tx) => strikeOff(tx, linkId, chatId));
		deps.metrics.catchUpChatsLeftOut.inc({ failure: call.failure.toLowerCase() });
		const ids: LogIds = { linkId, roomId, failure: call.failure };
		deps.logger[isTemporary(call.failure) ? 'warn' : 'error'](ids, 'portal room left unread');
		return null;
	}
	const changes = await deps.database.db.transaction(async (tx) => {
		if (!(await keepLink(tx, linkId))) return 0;
		const saved = await saveChanges(tx, {
			linkId,
			linkedAt,
			chatId,
			period,
			messages: listed.value
		});
		await strikeOff(tx, linkId, chatId);
		return saved;
	});
	if (changes > 0) deps.onStored();
	return {
		modified: listed.value.length,
		deleted: listed.value.filter(({ deletedAt }) => deletedAt !== null).length,
		changes
	};
}

// Reads again the oldest message that the room shows, once it has been there a day. A retention rule
// erases a chat's oldest messages first, for everyone in it, and no Microsoft page says whether Graph
// then notifies it, nor lists it as deleted (#574). Only the log tells that Teams no longer serves the
// message, or serves it as deleted: what one account no longer reads, the others may still have, and a
// redaction cannot be undone.
async function readOldestMessage(
	deps: RoomChangesDeps,
	access: LinkAccess,
	chatId: string,
	ids: LogIds
): Promise<OldestMessageRead | FailedCall> {
	const carriedUntil = new Date(Date.now() - OLDEST_MESSAGE_AGE_MS);
	const messageId = await findOldestShownMessage(deps.database, chatId, carriedUntil);
	if (messageId === null) return NO_OLDEST_READ;
	await sleep(CHAT_READ_INTERVAL_MS);
	const read = await deps.adapter.readMessage(access, chatId, messageId);
	if (!read.ok && read.failure !== 'NOT_FOUND') {
		const call = makeFailedCall('readMessage', read);
		const isStop = call.failure === 'RATE_LIMITED' || call.failure === 'SIGN_IN_REQUIRED';
		return isStop ? call : NO_OLDEST_READ;
	}
	if (read.ok && read.value.deletedAt === null) return { oldestRead: 1, oldestGone: 0 };
	const answer = read.ok ? 'deleted' : read.failure;
	deps.logger.info({ ...ids, messageId, answer }, 'oldest message of a portal room not served');
	return { oldestRead: 1, oldestGone: 1 };
}

// The chat's portal room, whose changes are read from its opening the first time; null when the room
// closed or was found encrypted since.
async function fetchRoom(deps: RoomChangesDeps, chatId: string): Promise<RoomToRead | null> {
	const [room] = await deps.database.db
		.select({
			roomId: portalRooms.roomId,
			createdAt: portalRooms.createdAt,
			changesReadUntil: portalRooms.changesReadUntil
		})
		.from(portalRooms)
		.where(and(eq(portalRooms.teamsChatId, chatId), isNull(portalRooms.encryptedAt)));
	if (room === undefined) return null;
	return { roomId: room.roomId, since: room.changesReadUntil ?? room.createdAt };
}

async function strikeOff(tx: DatabaseTransaction, linkId: string, chatId: string): Promise<void> {
	await tx
		.update(catchUps)
		.set({ roomsToRead: sql`array_remove(${catchUps.roomsToRead}, ${chatId})` })
		.where(eq(catchUps.linkId, linkId));
}
