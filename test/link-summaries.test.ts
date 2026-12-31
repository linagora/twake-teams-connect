import { describe, expect, inject, it } from 'vitest';

import { connectDatabase } from '../src/infra/db.js';
import { fetchLinkSummaries, type LinkSummary } from '../src/modules/link/summaries.js';
import { createDatabase, migrateFully, migrateUpTo, saveOlderLink } from './harness/postgres.js';

// The last migration before the links keep the address of their account.
const BEFORE_ADDRESSES = '0044_inbox_interrupted_runs';
const OLDER_LINK = {
	matrixUserId: '@dora:localhost',
	tenantId: '5b0e7a34-6d3f-4c0a-9a56-2f4f3c1f7f10',
	teamsUserId: 'c6a4f7c2-0b0d-4f0b-8a0e-9b1d5a7e2c31',
	linkedAt: new Date('2026-12-01T08:00:00Z')
};
const ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

async function fetchSummariesOf(url: string): Promise<LinkSummary[]> {
	const database = connectDatabase(url);
	try {
		return await fetchLinkSummaries(database);
	} finally {
		await database.close();
	}
}

// What the platform reads in the database of a bridge that has not started on the platform's build
// yet, as one that stops at its start on an allowlist entry it refuses, and whose allowlist an
// admin has to read to correct it.
describe("the platform's read of a bridge's links", () => {
	it('gives them without the address of their account while their table does not keep it', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, BEFORE_ADDRESSES);
		await saveOlderLink(url, OLDER_LINK, ENCRYPTION_KEY);
		const { matrixUserId, tenantId } = OLDER_LINK;
		const summary = { matrixUserId, tenantId, brokenAt: null, accountEmail: null };

		expect(await fetchSummariesOf(url)).toEqual([summary]);

		await migrateFully(url);

		expect(await fetchSummariesOf(url)).toEqual([summary]);
	});
});
