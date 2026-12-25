import { and, eq, isNotNull, isNull, or, type SQL } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { portalRooms } from '../bridging/schema.js';
import { links } from '../link/schema.js';
import { roomReviews } from './schema.js';

// A statement takes at most 65,535 values, which these rows of four stay well under.
const ROWS_PER_INSERT = 1_000;

// In the transaction that ended the links of these internal users, queues the review of each portal
// room they may be in (#17): the homeserver alone tells which hold them. A 1:1's room opened since
// #40 records its internal user, so that only theirs is reviewed; a group's room, a 1:1's the
// bridge opened before, and a 1:1 handed to the bridge bot, whose internal users its columns no
// longer tell, are reviewed for every user. A room found encrypted is relayed no more and keeps its
// members (#12). Returns how many reviews it queued.
export async function enqueueReviewsOfEndedLinks(
	tx: DatabaseTransaction,
	ended: readonly { readonly matrixUserId: string }[]
): Promise<number> {
	let queued = 0;
	for (const matrixUserId of new Set(ended.map((link) => link.matrixUserId))) {
		const rooms = await selectRoomsToReview(
			tx,
			or(isNull(portalRooms.internalUserId), eq(portalRooms.internalUserId, matrixUserId))
		);
		await insertReviews(
			tx,
			rooms.map(({ teamsChatId }) => ({
				kind: 'link_ended' as const,
				teamsChatId,
				matrixUserId,
				teamsUserId: null
			}))
		);
		queued += rooms.length;
	}
	return queued;
}

// In the transaction that made a link, queues the review of each portal room where the ghost of its
// Teams account may be (#17): the homeserver alone tells which. A 1:1's room opened since #40
// records the Teams user its ghost stands for, so that only the rooms of that Teams user are
// reviewed; a group's room, a 1:1's the bridge opened before, and a 1:1 handed to the bridge bot,
// whose Teams user its columns no longer tell, are reviewed for every link. A room found encrypted
// is relayed no more and keeps its members (#12). Returns how many reviews it queued.
export async function enqueueReviewsOfStartedLink(
	tx: DatabaseTransaction,
	link: { readonly matrixUserId: string; readonly teamsUserId: string }
): Promise<number> {
	const teamsUserId = link.teamsUserId.toLowerCase();
	const rooms = await selectRoomsToReview(
		tx,
		or(isNull(portalRooms.teamsUserId), eq(portalRooms.teamsUserId, teamsUserId))
	);
	await insertReviews(
		tx,
		rooms.map(({ teamsChatId }) => ({
			kind: 'link_started' as const,
			teamsChatId,
			matrixUserId: link.matrixUserId,
			teamsUserId
		}))
	);
	return rooms.length;
}

// In the transaction that ends the handling of a notification whose message Teams refused to read
// with the link's access, as it did to an account removed from a group chat, which an account that
// left it is taken to meet too (#17), queues the review of the chat's portal room, unless one
// waits already: the room closes when no link reads the chat any more. Nothing is queued for a chat
// with no room, or one found encrypted, or a 1:1's, which nobody leaves, or for a link that ended
// meanwhile.
export async function enqueueReviewOfRefusedRead(
	tx: DatabaseTransaction,
	read: { readonly linkId: string; readonly teamsChatId: string }
): Promise<void> {
	const [link] = await tx
		.select({ matrixUserId: links.matrixUserId })
		.from(links)
		.where(eq(links.id, read.linkId));
	if (link === undefined) return;
	const [room] = await tx
		.select({ teamsChatId: portalRooms.teamsChatId })
		.from(portalRooms)
		.where(
			and(
				eq(portalRooms.teamsChatId, read.teamsChatId),
				eq(portalRooms.chatType, 'group'),
				isNull(portalRooms.encryptedAt)
			)
		);
	if (room === undefined) return;
	const [waiting] = await tx
		.select({ id: roomReviews.id })
		.from(roomReviews)
		.where(
			and(eq(roomReviews.kind, 'read_refused'), eq(roomReviews.teamsChatId, read.teamsChatId))
		);
	if (waiting !== undefined) return;
	await insertReviews(tx, [
		{
			kind: 'read_refused',
			teamsChatId: read.teamsChatId,
			matrixUserId: link.matrixUserId,
			teamsUserId: null
		}
	]);
}

// The portal rooms a change of links may reach: a group's, a 1:1 handed to the bridge bot, and the
// 1:1s that the condition on their own columns selects. A room found encrypted is none. A room
// that closes before the review's turn ends the review with nothing to do (room_reviews).
async function selectRoomsToReview(
	tx: DatabaseTransaction,
	isOneOnOneReached: SQL | undefined
): Promise<{ readonly teamsChatId: string }[]> {
	return tx
		.select({ teamsChatId: portalRooms.teamsChatId })
		.from(portalRooms)
		.where(
			and(
				isNull(portalRooms.encryptedAt),
				or(
					eq(portalRooms.chatType, 'group'),
					isNotNull(portalRooms.handedToBotAt),
					isOneOnOneReached
				)
			)
		);
}

async function insertReviews(
	tx: DatabaseTransaction,
	reviews: readonly (typeof roomReviews.$inferInsert)[]
): Promise<void> {
	for (let start = 0; start < reviews.length; start += ROWS_PER_INSERT) {
		await tx.insert(roomReviews).values(reviews.slice(start, start + ROWS_PER_INSERT));
	}
}
