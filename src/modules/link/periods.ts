import { and, asc, gt, inArray, isNull, sql } from 'drizzle-orm';

import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { linkPeriods } from './schema.js';

// A period of a link, from its making until its end, or still open: the platform bills an internal
// user for each month one of their periods overlaps.
export interface LinkPeriod {
	readonly id: string;
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

export interface MadeLink {
	readonly id: string;
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly linkedAt: Date;
}

// Opens the period of a link just made, from the time it was made.
export async function openLinkPeriod(tx: DatabaseTransaction, link: MadeLink): Promise<void> {
	await tx
		.insert(linkPeriods)
		.values({
			linkId: link.id,
			matrixUserId: link.matrixUserId,
			tenantId: link.tenantId,
			startedAt: link.linkedAt
		})
		.onConflictDoNothing();
}

// Closes the periods of the links that end, in the transaction that ends them.
export async function closeLinkPeriods(
	tx: DatabaseTransaction,
	linkIds: readonly string[]
): Promise<void> {
	if (linkIds.length === 0) return;
	await tx
		.update(linkPeriods)
		.set({ endedAt: sql`now()` })
		.where(and(inArray(linkPeriods.linkId, [...linkIds]), isNull(linkPeriods.endedAt)));
}

// A Matrix user id is 255 bytes at most (the Matrix specification, read 2026-12-31): the platform,
// which reads the periods from a database that another process owns, takes no more of it.
const MOST_MATRIX_USER_ID_CHARACTERS = 255;

// A page of the periods in the order of their ids, the first `size` after the id given, or from the
// first where none is: the platform copies them page by page.
export async function fetchLinkPeriodsPage(
	database: DatabaseHandle,
	after: string | null,
	size: number
): Promise<LinkPeriod[]> {
	return database.db
		.select({
			id: linkPeriods.id,
			matrixUserId: sql<string>`left(${linkPeriods.matrixUserId}, ${MOST_MATRIX_USER_ID_CHARACTERS})`,
			tenantId: linkPeriods.tenantId,
			startedAt: linkPeriods.startedAt,
			endedAt: linkPeriods.endedAt
		})
		.from(linkPeriods)
		.where(after === null ? undefined : gt(linkPeriods.id, after))
		.orderBy(asc(linkPeriods.id))
		.limit(size);
}
