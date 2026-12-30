import { and, eq, inArray, isNull, lte, or, sql } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import type { LinkAccess, Period } from '../../product/port.js';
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
interface UnreadRoom {
	readonly roomId: string;
	readonly since: Date;
}

// What stopped the reads: a call that failed, or an error of the bridge's.
interface Stop {
	readonly call: FailedCall | null;
}

// What the read of a portal room brought: the messages that Teams listed as modified since the last one,
// those of them that it listed as deleted, and the changes stored for the inbox worker.
interface RoomRead {
	readonly modified: number;
	readonly deleted: number;
	readonly changes: number;
}

const NOTHING_READ: RoomRead = { modified: 0, deleted: 0, changes: 0 };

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
			changes: sum.changes + read.changes
		}),
		NOTHING_READ
	);
}

// Stores what changed in the chat since the room's last read, up to the link's reconciliation, and
// strikes the room off the link's in the same transaction. A room that another read took so far since
// is struck off as it is. A chat Teams does not list is struck off too, and counted. Gives back a call
// that Teams throttled, or whose access token Microsoft refused, which leaves the room to read.
async function readRoom(
	deps: RoomChangesDeps,
	{ linkId, linkedAt, reconciledAt }: LinkWithRooms,
	access: LinkAccess,
	chatId: string
): Promise<RoomRead | FailedCall> {
	const room = await fetchUnreadRoom(deps, chatId, reconciledAt);
	if (room === null) {
		await deps.database.db.transaction((tx) => strikeOff(tx, linkId, chatId));
		return NOTHING_READ;
	}
	const period: Period = { after: room.since, before: reconciledAt };
	const listed = await deps.adapter.listMessagesModified(access, chatId, period);
	if (!listed.ok) {
		const call = makeFailedCall('listMessagesModified', listed);
		if (call.failure === 'RATE_LIMITED' || call.failure === 'SIGN_IN_REQUIRED') return call;
		await deps.database.db.transaction((tx) => strikeOff(tx, linkId, chatId));
		deps.metrics.catchUpChatsLeftOut.inc({ failure: call.failure.toLowerCase() });
		const ids: LogIds = { linkId, roomId: room.roomId, failure: call.failure };
		deps.logger[isTemporary(call.failure) ? 'warn' : 'error'](ids, 'portal room left unread');
		return NOTHING_READ;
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

// The chat's portal room, whose changes are read from its opening the first time; null when the room
// closed or was found encrypted since, or when another read went as far as the reconciliation.
async function fetchUnreadRoom(
	deps: RoomChangesDeps,
	chatId: string,
	reconciledAt: Date
): Promise<UnreadRoom | null> {
	const [room] = await deps.database.db
		.select({
			roomId: portalRooms.roomId,
			createdAt: portalRooms.createdAt,
			changesReadUntil: portalRooms.changesReadUntil
		})
		.from(portalRooms)
		.where(and(eq(portalRooms.teamsChatId, chatId), isNull(portalRooms.encryptedAt)));
	if (room === undefined) return null;
	const since = room.changesReadUntil ?? room.createdAt;
	return since < computeNextStart(reconciledAt) ? { roomId: room.roomId, since } : null;
}

async function strikeOff(tx: DatabaseTransaction, linkId: string, chatId: string): Promise<void> {
	await tx
		.update(catchUps)
		.set({ roomsToRead: sql`array_remove(${catchUps.roomsToRead}, ${chatId})` })
		.where(eq(catchUps.linkId, linkId));
}
