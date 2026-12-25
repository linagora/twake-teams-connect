import { and, eq, isNotNull, isNull, or, type SQL } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { portalRooms } from '../bridging/schema.js';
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
