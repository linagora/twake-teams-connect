import { inArray, sql } from 'drizzle-orm';

import type { DatabaseTransaction } from '../../infra/db.js';
import { catchUps, type CatchUpRequestReason } from './schema.js';

// A request for a read of a link's chats sooner than the reconciliation, and when it came by the
// database's clock, which every process of the bridge shares.
export interface CatchUpRequest {
	readonly reason: CatchUpRequestReason;
	readonly requestedAt: Date;
}

// Adds the link's catch-up, its cursor at the time of linking: in the transaction that makes the
// link.
export async function addCatchUp(tx: DatabaseTransaction, linkId: string): Promise<void> {
	await tx.insert(catchUps).values({ linkId });
}

// Asks for a read of each link's chats at once, from its cursor, past any wait for a retry, and
// gives back the links whose catch-up took it. A read whose period ends after the request answers
// it; one under way when it came leaves it to the next read.
export async function requestCatchUps(
	tx: DatabaseTransaction,
	linkIds: readonly string[],
	reason: CatchUpRequestReason
): Promise<string[]> {
	if (linkIds.length === 0) return [];
	const requested = await tx
		.update(catchUps)
		.set({ requestReason: reason, requestedAt: sql`now()`, nextAttemptAt: new Date() })
		.where(inArray(catchUps.linkId, [...linkIds]))
		.returning({ linkId: catchUps.linkId });
	return requested.map(({ linkId }) => linkId);
}

export function findRequest(catchUp: typeof catchUps.$inferSelect): CatchUpRequest | null {
	const { requestReason, requestedAt } = catchUp;
	if (requestReason === null || requestedAt === null) return null;
	return { reason: requestReason, requestedAt };
}

// Whether a read whose period ends at that moment answers the request.
export function isAnsweredBy(request: CatchUpRequest, readingUntil: Date): boolean {
	return request.requestedAt <= readingUntil;
}
