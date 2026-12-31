import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { waitUntil } from './harness/wait.js';

// What the platform asks of a bridge's database, which the bridge's role owns: the platform reads it
// as that role, so that whatever the database holds, a view that never answers included, costs the
// platform a bounded time.

const ORGANIZATION = 'org-database';
// More than the platform copies at once, so that its copy comes in several pages.
const PERIODS = 12_345;
const STATEMENT_TIMEOUT_MS = 30_000;

describe("the platform's reads of a bridge's database", () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	const withDatabase = async <T>(
		url: string,
		work: (sql: postgres.Sql) => Promise<T>
	): Promise<T> => {
		const sql = postgres(url, { max: 1, onnotice: () => undefined });
		try {
			return await work(sql);
		} finally {
			await sql.end({ timeout: 5 });
		}
	};
	// The bridge's database as its owner sees it: the test's admin, which owns every role's database.
	const makeBridgeDatabaseUrl = (): string => {
		const url = new URL(inject('postgresAdminUrl'));
		url.pathname = `/teamsconnect_${bridgeId}`;
		return url.toString();
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: `${ORGANIZATION}.example.com` }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_LINK_PERIODS_COPY_SECONDS: '1' }
		});
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: `${randomUUID().slice(0, 8)}.example.com`,
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.example.com',
			tenants: {
				home: { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] },
				partners: []
			}
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		bridgeId = (created.body as { id: string }).id;
	}, 300_000);

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('copies the periods of a bridge that holds more than one page of them, all of them', async () => {
		await withDatabase(
			makeBridgeDatabaseUrl(),
			(sql) => sql`
				insert into link_periods (link_id, matrix_user_id, tenant_id, started_at)
				select gen_random_uuid(), '@person' || n || ':example.com', gen_random_uuid(), now()
				from generate_series(1, ${PERIODS}::int) as n
			`
		);

		await waitUntil(
			async () =>
				(await withDatabase(
					platform.databaseUrl,
					(sql) =>
						sql<{ count: number }[]>`
							select count(*)::int as count from platform.link_periods where bridge_id = ${bridgeId}
						`
				).then(([row]) => row?.count)) === PERIODS,
			'every period of the bridge to be copied',
			{ timeoutMs: 60_000 }
		);
	}, 120_000);

	it('fails the deletion of a bridge whose database does not answer in time, at its step, and ends it once that database is dropped', async () => {
		// A view in place of the bridge's links, as the owner of a database may make: each read of it
		// waits an hour. The test's admin acts as the bridge's role, which owns the database.
		await withDatabase(makeBridgeDatabaseUrl(), async (sql) => {
			await sql.unsafe(`set role "teamsconnect_${bridgeId}"`);
			await sql`alter table links rename to links_kept`;
			await sql`create view links as select l.* from links_kept l, (select pg_sleep(3600)) as asleep`;
		});
		const started = Date.now();

		const failed = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(failed).toMatchObject({
			status: 502,
			body: { error: 'failed', step: 'links', reason: 'Failed with the code 57014' }
		});
		// The platform's own limit on a statement, once the bridge's process, which it stops first, is gone.
		expect(Date.now() - started).toBeLessThan(STATEMENT_TIMEOUT_MS * 3);

		// What whoever runs the platform does: drops the database the bridge's role owns, then asks again.
		await withDatabase(inject('postgresAdminUrl'), (sql) =>
			sql.unsafe(`drop database "teamsconnect_${bridgeId}" with (force)`)
		);
		const deleted = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(deleted).toMatchObject({ status: 200, body: { id: bridgeId, state: 'deleted' } });
		expect(await platform.databaseExists(`teamsconnect_${bridgeId}`)).toBe(false);
		expect(await platform.roleExists(`teamsconnect_${bridgeId}`)).toBe(false);
	}, 180_000);
});
