import { sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { links } from './schema.js';

// What the platform reads of a link: whose it is, in which tenant, since when Microsoft no longer
// lets the bridge act through its account, null while it does, and the address of that account,
// null while the bridge has not read it, which the platform compares with the allowlist entry's.
// Never the refresh token, which only the bridge opens, nor the account's id or the direct chat.
export interface LinkSummary {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly brokenAt: Date | null;
	readonly accountEmail: string | null;
}

// Every link the bridge holds, broken ones included, with these columns and no other, so that no
// token leaves the database: the bridge serves no list of its internal users. A bridge that has not
// started on this build, as one whose start stops on its allowlist, holds a table older than the
// accounts' addresses, and its allowlist has to be read to be corrected.
export async function fetchLinkSummaries(database: DatabaseHandle): Promise<LinkSummary[]> {
	const isAddressKept = await hasAccountEmailColumn(database);
	return database.db
		.select({
			matrixUserId: links.matrixUserId,
			tenantId: links.tenantId,
			brokenAt: links.brokenAt,
			accountEmail: isAddressKept ? links.accountEmail : sql<null>`null`
		})
		.from(links);
}

async function hasAccountEmailColumn(database: DatabaseHandle): Promise<boolean> {
	const [column] = await database.sql<{ present: boolean }[]>`
		select exists (
			select 1 from pg_attribute
			where attrelid = to_regclass('links') and attname = 'account_email' and not attisdropped
		) as present
	`;
	return column?.present === true;
}
