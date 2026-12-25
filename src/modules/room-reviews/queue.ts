import { and, eq, isNull, or } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { portalRooms } from '../bridging/schema.js';
import { roomReviews } from './schema.js';

// A statement takes at most 65,535 values, which these rows of three stay well under.
const ROWS_PER_INSERT = 1_000;

// In the transaction that ended the links of these internal users, queues the review of each portal
// room they may be in (#17): the homeserver alone tells which hold them. A 1:1's room opened since
// #40 records its internal user, so that only theirs is reviewed; a group's room, and a 1:1's the
// bridge opened before, may hold anyone. A room found encrypted is relayed no more and keeps its
// members (#12). Returns how many reviews it queued.
export async function enqueueReviewsOfEndedLinks(
	tx: DatabaseTransaction,
	ended: readonly { readonly matrixUserId: string }[]
): Promise<number> {
	let queued = 0;
	for (const matrixUserId of new Set(ended.map((link) => link.matrixUserId))) {
		const rooms = await tx
			.select({ teamsChatId: portalRooms.teamsChatId })
			.from(portalRooms)
			.where(
				and(
					isNull(portalRooms.encryptedAt),
					or(
						eq(portalRooms.chatType, 'group'),
						isNull(portalRooms.internalUserId),
						eq(portalRooms.internalUserId, matrixUserId)
					)
				)
			);
		for (let start = 0; start < rooms.length; start += ROWS_PER_INSERT) {
			await tx.insert(roomReviews).values(
				rooms.slice(start, start + ROWS_PER_INSERT).map(({ teamsChatId }) => ({
					kind: 'link_ended' as const,
					teamsChatId,
					matrixUserId
				}))
			);
		}
		queued += rooms.length;
	}
	return queued;
}
