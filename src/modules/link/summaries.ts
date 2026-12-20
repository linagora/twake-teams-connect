import type { DatabaseHandle } from '../../infra/db.js';
import { links } from './schema.js';

// What the platform reads of a link: whose it is, in which tenant, and since when Microsoft no
// longer lets the bridge act through its account, null while it does. Never the refresh token,
// which only the bridge opens, nor the Teams account or the direct chat.
export interface LinkSummary {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly brokenAt: Date | null;
}

// Every link the bridge holds, broken ones included, with these columns and no other, so that no
// token leaves the database: the bridge serves no list of its internal users.
export async function fetchLinkSummaries(database: DatabaseHandle): Promise<LinkSummary[]> {
	return database.db
		.select({
			matrixUserId: links.matrixUserId,
			tenantId: links.tenantId,
			brokenAt: links.brokenAt
		})
		.from(links);
}
