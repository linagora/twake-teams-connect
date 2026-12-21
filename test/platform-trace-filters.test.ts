import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	COMMAND_LINE_AUTHOR,
	daysAgo,
	makeApplicationAuthor,
	makeConsoleAuthor,
	makeEarlierPersonAuthor,
	saveTraceRecords,
	type SeededAuthor,
	type SeededTraceRecord
} from './harness/trace-records.js';

// What the Twake dashboard reads of the platform's trace: the whole of it, newest first, each
// change's author with the application and the role, and the filters that narrow it. The records
// are written as the platform's tables keep them, since no interface of the platform writes some
// of the authors yet.
const DASHBOARD_TOKEN = makeToken();

// A record of the trace, as the Twake dashboard reads it.
interface DashboardRecord {
	readonly id: number;
	readonly at: string;
	readonly author: {
		readonly address: string | null;
		readonly application: string | null;
		readonly role: string | null;
	};
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
}

interface DashboardPage {
	readonly records: readonly DashboardRecord[];
	readonly next: number | null;
}

const ADAM_AT_TWAKE_PRO = makeApplicationAuthor(
	'twake-pro',
	'adam@acme.example.com',
	'organization-admin'
);
const ADAM_AT_CONSOLE = makeConsoleAuthor('Adam@Acme.Example.com', 'organization-admin');
const GUS_AT_TWAKE_PRO = makeApplicationAuthor(
	'twake-pro',
	'gus@globex.example.com',
	'organization-admin'
);
const LENA_AT_DASHBOARD = makeApplicationAuthor(
	'dashboard',
	'lena@linagora.example.com',
	'platform-admin'
);
const LENA_AT_CONSOLE = makeConsoleAuthor('Lena@Linagora.Example.com', 'platform-admin');
const OLD_PERSON = makeEarlierPersonAuthor('Old@Linagora.Example.com');
// A change by the command line before the trace kept the application.
const EARLIER_COMMAND_LINE: SeededAuthor = {
	kind: 'command-line',
	application: null,
	role: null,
	subject: null,
	email: null
};

interface WorldRecord extends SeededTraceRecord {
	// The id the database gave it, known once written.
	id: number;
}

// The first records, as the order of their writing gives them ids, the oldest first. The last of
// the first group is written late: its change dates from before the records that precede it.
const FIRST_RECORDS: readonly Omit<SeededTraceRecord, 'id'>[] = [
	{
		at: daysAgo(40),
		author: COMMAND_LINE_AUTHOR,
		organizationId: 'acme',
		action: 'bridge.create',
		targets: [{ kind: 'bridge', id: 'a1b2c3d4e5f6', change: 'added' }],
		outcome: 'done'
	},
	{
		at: daysAgo(39),
		author: COMMAND_LINE_AUTHOR,
		organizationId: 'globex',
		action: 'bridge.create',
		targets: [{ kind: 'bridge', id: '0f1e2d3c4b5a', change: 'added' }],
		outcome: 'done'
	},
	{
		at: daysAgo(30),
		author: ADAM_AT_CONSOLE,
		organizationId: 'acme',
		action: 'tenants.set',
		targets: [{ kind: 'bridge', id: 'a1b2c3d4e5f6', change: null }],
		outcome: 'done'
	},
	{
		at: daysAgo(29),
		author: OLD_PERSON,
		organizationId: 'acme',
		action: 'allowlist.set',
		targets: [{ kind: 'matrix-user', id: '@mia:acme.example.com', change: 'added' }],
		outcome: 'done'
	},
	{
		at: daysAgo(20),
		author: ADAM_AT_TWAKE_PRO,
		organizationId: 'acme',
		action: 'allowlist.set',
		outcome: 'invalid'
	},
	{
		at: daysAgo(19),
		author: GUS_AT_TWAKE_PRO,
		organizationId: 'globex',
		action: 'connection.ask',
		targets: [{ kind: 'connection', id: '7c1d9e45-8a2b-4f36-a0d7-3b5e1f9c6a82', change: 'added' }],
		outcome: 'done'
	},
	{
		at: daysAgo(18),
		author: LENA_AT_DASHBOARD,
		organizationId: 'initech',
		action: 'bridge.create',
		targets: [{ kind: 'bridge', id: 'f08b4d6a2c13', change: null }],
		outcome: 'failed',
		step: 'registrations',
		reason: 'The control plane answered 503 to the update of initech'
	},
	{
		at: daysAgo(10),
		author: LENA_AT_CONSOLE,
		organizationId: 'acme',
		action: 'tenants.set',
		targets: [{ kind: 'bridge', id: 'a1b2c3d4e5f6', change: null }],
		outcome: 'done'
	},
	{
		at: daysAgo(9),
		author: ADAM_AT_TWAKE_PRO,
		organizationId: 'acme',
		action: 'connection.use',
		targets: [{ kind: 'tenant', id: 'b83d5e07-92c1-4f6a-8a3e-5d7c1e9f0a42', change: 'added' }],
		outcome: 'done'
	},
	{
		at: daysAgo(8),
		author: ADAM_AT_TWAKE_PRO,
		organizationId: 'acme',
		action: 'allowlist.set',
		outcome: 'done'
	},
	{
		at: daysAgo(7),
		author: EARLIER_COMMAND_LINE,
		organizationId: 'globex',
		action: 'bridge.delete',
		outcome: 'done'
	},
	{
		at: daysAgo(6),
		author: GUS_AT_TWAKE_PRO,
		organizationId: 'globex',
		action: 'connection.revoke',
		outcome: 'done'
	},
	{
		at: daysAgo(5),
		author: LENA_AT_DASHBOARD,
		organizationId: null,
		action: 'bridge.create',
		outcome: 'invalid'
	},
	{
		at: daysAgo(4),
		author: ADAM_AT_TWAKE_PRO,
		organizationId: 'acme',
		action: 'connection.use',
		outcome: 'expired'
	},
	{
		at: daysAgo(3),
		author: LENA_AT_DASHBOARD,
		organizationId: 'initech',
		action: 'tenants.set',
		outcome: 'not found'
	},
	{
		at: daysAgo(2),
		author: ADAM_AT_CONSOLE,
		organizationId: 'acme',
		action: 'allowlist.set',
		outcome: 'done'
	},
	{
		at: daysAgo(25),
		author: COMMAND_LINE_AUTHOR,
		organizationId: 'acme',
		action: 'tenants.set',
		outcome: 'done'
	}
];
// Enough older records for a page of the default size to leave one behind.
const BULK_RECORDS: readonly Omit<SeededTraceRecord, 'id'>[] = Array.from(
	{ length: 40 },
	(_, index) => ({
		at: daysAgo(100 - index),
		author: COMMAND_LINE_AUTHOR,
		organizationId: 'bulk',
		action: 'allowlist.set',
		outcome: 'done'
	})
);

describe("what the Twake dashboard reads of the platform's trace", () => {
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// Every record of the trace, the oldest first, as written.
	let written: WorldRecord[] = [];

	const callDashboard = (path: string) =>
		callApplication(platform, `/dashboard${path}`, { token: DASHBOARD_TOKEN });
	const readPage = async (query = ''): Promise<DashboardPage> => {
		const answer = await callDashboard(`/trace${query}`);
		expect(answer.status).toBe(200);
		return answer.body as DashboardPage;
	};
	// The records written, newest first, as the trace orders them.
	const newestFirst = (): WorldRecord[] =>
		written.toSorted((first, second) => second.id - first.id);

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN }
		});
		platform.logGuard.addCanary(DASHBOARD_TOKEN);
		const records = [...BULK_RECORDS, ...FIRST_RECORDS];
		const ids = await saveTraceRecords(platform.databaseUrl, records);
		written = records.map((record, index) => ({ ...record, id: ids[index] ?? 0 }));
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		expect(failures).toEqual([]);
	});

	describe('a page of the trace', () => {
		it("tells each record's author with the application and the role, and a person's address in lowercase", async () => {
			const page = await readPage('?limit=200');

			const byId = new Map(page.records.map((record) => [record.id, record]));
			const authorOf = (index: number) =>
				byId.get(written[BULK_RECORDS.length + index]?.id ?? 0)?.author;
			expect(authorOf(0)).toEqual({ address: null, application: 'command-line', role: null });
			expect(authorOf(2)).toEqual({
				address: 'adam@acme.example.com',
				application: 'console',
				role: 'organization-admin'
			});
			expect(authorOf(3)).toEqual({
				address: 'old@linagora.example.com',
				application: null,
				role: null
			});
			expect(authorOf(4)).toEqual({
				address: 'adam@acme.example.com',
				application: 'twake-pro',
				role: 'organization-admin'
			});
			expect(authorOf(6)).toEqual({
				address: 'lena@linagora.example.com',
				application: 'dashboard',
				role: 'platform-admin'
			});
			expect(authorOf(10)).toEqual({ address: null, application: null, role: null });
		});

		it("tells a record's organization, action, targets and outcome, and a failure's step and reason", async () => {
			const page = await readPage('?limit=200');

			const failure = page.records.find(({ outcome }) => outcome === 'failed');
			expect(failure).toEqual({
				id: written[BULK_RECORDS.length + 6]?.id,
				at: written[BULK_RECORDS.length + 6]?.at.toISOString(),
				author: {
					address: 'lena@linagora.example.com',
					application: 'dashboard',
					role: 'platform-admin'
				},
				organizationId: 'initech',
				action: 'bridge.create',
				targets: [{ kind: 'bridge', id: 'f08b4d6a2c13', change: null }],
				outcome: 'failed',
				step: 'registrations',
				reason: 'The control plane answered 503 to the update of initech'
			});
			const record = page.records.find(({ action }) => action === 'bridge.delete');
			expect(record).toMatchObject({
				organizationId: 'globex',
				targets: [],
				outcome: 'done',
				step: null,
				reason: null
			});
			expect(page.records.find(({ organizationId }) => organizationId === null)).toMatchObject({
				action: 'bridge.create',
				outcome: 'invalid'
			});
		});

		it('is newest first, 50 records by default, and the next page begins after its last record', async () => {
			const first = await readPage();

			expect(first.records.map(({ id }) => id)).toEqual(
				newestFirst()
					.slice(0, 50)
					.map(({ id }) => id)
			);
			expect(first.next).toBe(first.records.at(-1)?.id);
			const second = await readPage(`?before=${String(first.next)}`);
			expect(second.records.map(({ id }) => id)).toEqual(
				newestFirst()
					.slice(50)
					.map(({ id }) => id)
			);
			expect(second.next).toBeNull();
		});
	});
});
