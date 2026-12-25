import { and, eq } from 'drizzle-orm';

import { makeFailureIds, type HomeserverFailure } from '../../homeserver/gateway.js';
import { enqueueRoomClosing } from '../../homeserver/outbox.js';
import type { LogIds } from '../../infra/errors.js';
import type { AccessCache, LinkAccessDeps } from '../link/access.js';
import { findLinkInChat, type LinkInChat } from './chat-link.js';
import { showGhostPhotos } from './ghost-photos.js';
import {
	fetchLinksByTeamsUserIds,
	fetchUsersWithLinks,
	splitGroupMembers
} from './member-links.js';
import {
	fetchPortalRoom,
	followGroupMembers,
	type FollowedMembers,
	type PortalRoomDeps
} from './portal-room.js';
import type { TemporaryFailure } from './retry.js';
import { portalRooms } from './schema.js';

export type RoomReviewDeps = LinkAccessDeps & PortalRoomDeps;

// The portal room to review, and the internal user whose link ended, who leaves it, if the review
// concerns one.
export interface ReviewedRoom {
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly endedUserId: string | null;
}

// What the review of a portal room came to: the room closed, or kept as it was with a broken link
// that may still read its chat; followed the chat's members; or is none to review, as one closed or
// found encrypted since. A failure that may pass leaves the review to a later attempt.
export type RoomReview =
	| { readonly kind: 'gone' }
	| { readonly kind: 'unreadable'; readonly failure: HomeserverFailure }
	| { readonly kind: 'closed'; readonly removed: number }
	| { readonly kind: 'kept'; readonly removed: number }
	| { readonly kind: 'followed'; readonly followed: FollowedMembers }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure };

// The internal users a room holds, joined or invited, and which of them have a link, in any state.
interface RoomPeople {
	readonly users: readonly string[];
	readonly withLinks: ReadonlySet<string>;
}

// A portal room lives while a link that is not broken reads its chat (#17): the review looks for one
// among the internal users with a link who have a member event in the room, one who left it by
// themselves included, and those whose Teams account has a ghost there, and ends in one of three
// ways. A link reads the chat: a group's room follows the chat's members with the listing that link
// gave, which brings back the ghost of an account whose link ended, takes out the internal user, and
// leaves the rest as the room follows them (#16); a 1:1's room stays as it is when its internal
// user is a linked member of the chat, as one whose other link reads it is, and closes otherwise,
// since a later message or link opens another for the chat. No link reads the chat, and none is
// broken: the room closes, with the bridge bot's notice, the ghosts and the bot leaving, and the
// internal users whose link ended with them; one Teams removed from the chat keeps the closed room
// and its history. A broken link, which may still read the chat, keeps the room as it is. A search
// whose answers tell nothing of the chat, as when the bridge's own credentials are rejected, closes
// nothing: it waits for a later attempt.
//
// It runs under the chat's lock, which the caller holds, and reads the room as it is then.
export async function reviewPortalRoom(
	deps: RoomReviewDeps,
	reviewed: ReviewedRoom,
	accesses: AccessCache,
	ids: LogIds
): Promise<RoomReview> {
	const room = await fetchPortalRoom(deps.database, reviewed.teamsChatId);
	if (room?.roomId !== reviewed.roomId || room.isEncrypted) return { kind: 'gone' };
	const roomIds = { ...ids, roomId: room.roomId };
	const listed = await deps.gateway.listRoomMembers(room.roomId);
	if (!listed.ok) {
		return listed.failure.kind === 'transient'
			? { kind: 'postponed', cause: { reason: 'room members failed', call: null } }
			: { kind: 'unreadable', failure: listed.failure };
	}
	const present = listed.value
		.filter(({ membership }) => membership === 'join' || membership === 'invite')
		.map(({ userId }) => userId);
	const users = present.filter((userId) => !deps.gateway.isBridgeUser(userId));
	const known = listed.value
		.map(({ userId }) => userId)
		.filter((userId) => !deps.gateway.isBridgeUser(userId));
	const withLinks = await fetchUsersWithLinks(deps.database, known);
	const people: RoomPeople = { users, withLinks };
	const ghostTeamsUserIds = present.flatMap((userId) =>
		deps.gateway.isBridgeUser(userId) ? (deps.ghosts.findTeamsUserId(userId) ?? []) : []
	);
	const ghostLinks = await fetchLinksByTeamsUserIds(deps.database, ghostTeamsUserIds);
	const candidates = new Set([
		...known.filter((userId) => withLinks.has(userId)),
		...ghostLinks.map(({ matrixUserId }) => matrixUserId)
	]);
	let postponed: TemporaryFailure | null = null;
	const mayStillRead = new Set<string>();
	for (const matrixUserId of candidates) {
		const found = await findLinkInChat(deps, matrixUserId, reviewed.teamsChatId, accesses, roomIds);
		switch (found.kind) {
			case 'found':
				return room.chatType === 'group'
					? followChat(deps, room.roomId, found, accesses)
					: reviewOneOnOne(deps, reviewed, people, found);
			case 'postponed':
				postponed ??= found.cause;
				break;
			case 'link_broken':
				mayStillRead.add(matrixUserId);
				break;
			case 'absent':
				if (found.isInconclusive) postponed ??= { reason: 'search inconclusive', call: null };
				break;
		}
	}
	if (postponed !== null) return { kind: 'postponed', cause: postponed };
	const leaving = computeLeaving(people, reviewed.endedUserId, mayStillRead);
	return mayStillRead.size > 0
		? keepRoomTakingOut(deps, reviewed, leaving, roomIds)
		: closeRoom(deps, reviewed, leaving);
}

// The internal users who leave a room that is closed or kept as it is: those without any link, whose
// links ended, and the one whose link the review is about, unless one of their other links, broken,
// may still read the chat.
function computeLeaving(
	{ users, withLinks }: RoomPeople,
	endedUserId: string | null,
	mayStillRead: ReadonlySet<string>
): string[] {
	return users.filter(
		(userId) => !withLinks.has(userId) || (userId === endedUserId && !mayStillRead.has(userId))
	);
}

// A link reads the chat: the room follows its members as that link lists them, and shows the photos
// of the ghosts that came back.
async function followChat(
	deps: RoomReviewDeps,
	roomId: string,
	found: Extract<LinkInChat, { readonly kind: 'found' }>,
	accesses: AccessCache
): Promise<RoomReview> {
	const group = await splitGroupMembers(deps.database, found.chat.members);
	const followed = await followGroupMembers(deps, roomId, group, found.ids);
	if (!followed.ok) {
		return { kind: 'postponed', cause: { reason: 'members failed', call: null } };
	}
	const source = {
		linkId: found.linkId,
		tenantId: found.access.tenantId,
		accesses,
		ids: found.ids
	};
	await showGhostPhotos(deps, source, roomId, group.unlinked);
	return { kind: 'followed', followed: followed.value };
}

// A link reads a 1:1's chat: its room stays when every internal user it holds is a linked member of
// the chat, and closes otherwise, as when the user whose link ended is the one the room holds.
async function reviewOneOnOne(
	deps: RoomReviewDeps,
	reviewed: ReviewedRoom,
	people: RoomPeople,
	found: Extract<LinkInChat, { readonly kind: 'found' }>
): Promise<RoomReview> {
	const { linkedUserIds } = await splitGroupMembers(deps.database, found.chat.members);
	if (people.users.every((userId) => linkedUserIds.includes(userId))) {
		return { kind: 'kept', removed: 0 };
	}
	return closeRoom(deps, reviewed, computeLeaving(people, reviewed.endedUserId, new Set()));
}

// The room closes in one transaction that deletes its record, so that a later link or message opens
// another room for the chat, and queues what the bridge says and does there (docs/decisions.md).
async function closeRoom(
	deps: RoomReviewDeps,
	reviewed: ReviewedRoom,
	leaving: readonly string[]
): Promise<RoomReview> {
	const { roomId, teamsChatId } = reviewed;
	const closed = await deps.database.db.transaction(async (tx) => {
		const deleted = await tx
			.delete(portalRooms)
			.where(and(eq(portalRooms.teamsChatId, teamsChatId), eq(portalRooms.roomId, roomId)))
			.returning({ roomId: portalRooms.roomId });
		if (deleted.length === 0) return false;
		await enqueueRoomClosing(tx, {
			roomId,
			notice: { kind: 'portalRoomClosed' },
			removed: leaving
		});
		return true;
	});
	return closed ? { kind: 'closed', removed: leaving.length } : { kind: 'gone' };
}

// A broken link may still read the chat: the room stays as it is, but for the internal users whose
// links ended, who leave it as the room's creator takes them out.
async function keepRoomTakingOut(
	deps: RoomReviewDeps,
	reviewed: ReviewedRoom,
	leaving: readonly string[],
	ids: LogIds
): Promise<RoomReview> {
	for (const userId of leaving) {
		const removed = await deps.gateway.takeOutOfRoom(reviewed.roomId, userId);
		if (removed.ok) continue;
		if (removed.failure.kind === 'transient') {
			return { kind: 'postponed', cause: { reason: 'removal failed', call: null } };
		}
		deps.logger.warn(makeFailureIds(removed.failure, ids), 'member not removed');
	}
	return { kind: 'kept', removed: leaving.length };
}
