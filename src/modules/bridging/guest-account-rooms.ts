import { and, eq, isNotNull, isNull, or } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Notice } from '../../notices.js';
import type { LinkNoticeSettings } from '../link/breaks.js';
import { links } from '../link/schema.js';
import { portalRooms } from './schema.js';

export interface GuestAccountRoomDeps {
	readonly database: DatabaseHandle;
	readonly logger: Logger;
	readonly linkNotices: LinkNoticeSettings;
	// The server the link to a portal room names, which the internal user's server is.
	readonly homeserverName: string;
}

// A Teams user who chatted with an internal user's licensed account writes to one of their guest
// accounts in a new chat, which gets its own portal room: the bridge bot then posts, once, in the
// licensed account's room a notice that links to the guest account's (#40), and that room keeps
// relaying its chat. The room of the chat given may be either: the one that opens second finds the
// other, as when a licensed account linked after the guest account opens its room with its link's
// read (#38). The notice waits until the licensed account's room has opened whole, its opening
// notice and its history posted, so that it comes after them. A room the bridge found encrypted
// takes no part (#12).
export async function ensureLicensedRoomPointed(
	deps: GuestAccountRoomDeps,
	teamsChatId: string,
	ids: LogIds
): Promise<void> {
	const toPoint = await findRoomToPoint(deps.database, teamsChatId);
	if (toPoint === null) return;
	const notice: Notice = {
		kind: 'guestAccountRoom',
		tenant: deps.linkNotices.findTenantName(toPoint.guestTenantId),
		url: makeRoomUrl(toPoint.guestRoomId, deps.homeserverName)
	};
	// The rooms of both chats may find each other at once: the one whose update points the room posts.
	const pointed = await deps.database.db.transaction(async (tx) => {
		const [updated] = await tx
			.update(portalRooms)
			.set({ pointedRoomId: toPoint.guestRoomId })
			.where(
				and(eq(portalRooms.teamsChatId, toPoint.licensedChatId), isNull(portalRooms.pointedRoomId))
			)
			.returning({ roomId: portalRooms.roomId });
		if (updated === undefined) return false;
		await enqueueHomeserverAction(tx, {
			kind: 'notice',
			roomId: toPoint.licensedRoomId,
			notice,
			audience: { kind: 'room' }
		});
		return true;
	});
	if (!pointed) return;
	deps.linkNotices.onNoticeQueued();
	deps.logger.info(
		{ ...ids, roomId: toPoint.licensedRoomId, guestRoomId: toPoint.guestRoomId },
		'portal room pointed to guest account room'
	);
}

// A licensed account's room still to point, and the guest account's room it points to.
interface RoomToPoint {
	readonly licensedChatId: string;
	readonly licensedRoomId: string;
	readonly guestRoomId: string;
	readonly guestTenantId: string;
}

// The licensed account's room still to point that the chat given makes, with its own room or the
// other: the first guest account's room when there are several; null when there is none.
async function findRoomToPoint(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<RoomToPoint | null> {
	const licensed = alias(portalRooms, 'licensed');
	const guest = alias(portalRooms, 'guest');
	const [found] = await database.db
		.select({
			licensedChatId: licensed.teamsChatId,
			licensedRoomId: licensed.roomId,
			guestRoomId: guest.roomId,
			guestTenantId: guest.accountTenantId
		})
		.from(licensed)
		.innerJoin(
			guest,
			and(
				eq(guest.internalUserId, licensed.internalUserId),
				eq(guest.teamsUserId, licensed.teamsUserId)
			)
		)
		.where(
			and(
				or(eq(licensed.teamsChatId, teamsChatId), eq(guest.teamsChatId, teamsChatId)),
				eq(licensed.accountKind, 'licensed'),
				isNull(licensed.pointedRoomId),
				isNull(licensed.encryptedAt),
				isNotNull(licensed.historyImportedAt),
				isNotNull(licensed.openingNoticeSettledAt),
				eq(guest.accountKind, 'guest'),
				isNull(guest.encryptedAt)
			)
		)
		.orderBy(guest.createdAt)
		.limit(1);
	if (found === undefined || found.guestTenantId === null) return null;
	return { ...found, guestTenantId: found.guestTenantId };
}

// The link to the guest account's room that the chat's own room points to, which a message its broken
// link did not send names: null without such a room, or when the guest account's link is broken too.
export async function fetchGuestRoomUrl(
	{ database, homeserverName }: Pick<GuestAccountRoomDeps, 'database' | 'homeserverName'>,
	teamsChatId: string
): Promise<string | null> {
	const licensed = alias(portalRooms, 'licensed');
	const guest = alias(portalRooms, 'guest');
	const [found] = await database.db
		.select({ roomId: guest.roomId })
		.from(licensed)
		.innerJoin(guest, eq(guest.roomId, licensed.pointedRoomId))
		.innerJoin(
			links,
			and(
				eq(links.matrixUserId, guest.internalUserId),
				eq(links.tenantId, guest.accountTenantId),
				isNull(links.brokenAt)
			)
		)
		.where(and(eq(licensed.teamsChatId, teamsChatId), isNull(guest.encryptedAt)));
	return found === undefined ? null : makeRoomUrl(found.roomId, homeserverName);
}

// A matrix.to link to the room, through the server that holds it: a link to a room without its
// alias "should supply at least one server using `via` in the URI’s query string" (Matrix
// specification v1.19, appendices, URIs, Routing, read 2026-12-17).
function makeRoomUrl(roomId: string, serverName: string): string {
	return `https://matrix.to/#/${encodeURIComponent(roomId)}?via=${encodeURIComponent(serverName)}`;
}
