import { and, inArray, isNull, sql } from 'drizzle-orm';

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

export async function fetchLinkPeriods(database: DatabaseHandle): Promise<LinkPeriod[]> {
	return database.db
		.select({
			id: linkPeriods.id,
			matrixUserId: linkPeriods.matrixUserId,
			tenantId: linkPeriods.tenantId,
			startedAt: linkPeriods.startedAt,
			endedAt: linkPeriods.endedAt
		})
		.from(linkPeriods);
}
