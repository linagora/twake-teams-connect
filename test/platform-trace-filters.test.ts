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

// The filters of a page, by the words of the query.
interface Filters {
	readonly organization?: string;
	readonly person?: string;
	readonly action?: string;
	readonly outcome?: string;
	readonly from?: string;
	readonly to?: string;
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

	describe('the filters', () => {
		const makeQuery = (filters: Filters, extra: Record<string, string> = {}): string => {
			const query = new URLSearchParams(extra);
			for (const [name, value] of Object.entries(filters)) {
				if (value !== undefined) query.set(name, value);
			}
			return `?${query.toString()}`;
		};
		// The records of every page, page after page, each as long as the limit but the last.
		const readEveryPage = async (filters: Filters, limit = 3): Promise<number[]> => {
			const ids: number[] = [];
			let before: number | null = null;
			do {
				const page: DashboardPage = await readPage(
					makeQuery(filters, {
						limit: String(limit),
						...(before === null ? {} : { before: String(before) })
					})
				);
				if (page.next !== null) expect(page.records).toHaveLength(limit);
				ids.push(...page.records.map(({ id }) => id));
				before = page.next;
			} while (before !== null);
			return ids;
		};
		const instantOf = (index: number): Date =>
			written[BULK_RECORDS.length + index]?.at ?? new Date(0);
		const isKept = (record: WorldRecord, filters: Filters): boolean => {
			const { author } = record;
			if (filters.organization !== undefined && record.organizationId !== filters.organization) {
				return false;
			}
			if (filters.person !== undefined) {
				const isPerson =
					filters.person === 'command-line'
						? author.kind === 'command-line'
						: author.email?.toLowerCase() === filters.person.toLowerCase();
				if (!isPerson) return false;
			}
			if (filters.action !== undefined && record.action !== filters.action) return false;
			if (filters.outcome !== undefined && record.outcome !== filters.outcome) return false;
			if (filters.from !== undefined && record.at.getTime() < Date.parse(filters.from))
				return false;
			return filters.to === undefined || record.at.getTime() < Date.parse(filters.to);
		};
		const expectEveryPageToKeep = async (filters: Filters, isEmpty = false): Promise<void> => {
			const expected = newestFirst()
				.filter((record) => isKept(record, filters))
				.map(({ id }) => id);

			expect(await readEveryPage(filters), JSON.stringify(filters)).toEqual(expected);
			expect(expected.length === 0, JSON.stringify(filters)).toBe(isEmpty);
		};

		it.each([
			['an organization', { organization: 'acme' }],
			['an organization with a single record', { organization: 'initech' }],
			['a person, by their address in lowercase', { person: 'adam@acme.example.com' }],
			['a person, whatever the capitals of their address', { person: 'ADAM@Acme.EXAMPLE.com' }],
			['a person that an earlier build recorded', { person: 'old@linagora.example.com' }],
			[
				'a person who signed in at the console and at the dashboard',
				{ person: 'Lena@linagora.example.com' }
			],
			['the command line', { person: 'command-line' }],
			['an action', { action: 'allowlist.set' }],
			['another action', { action: 'connection.use' }],
			['an outcome', { outcome: 'done' }],
			['a failure', { outcome: 'failed' }],
			['an outcome that is a refusal', { outcome: 'not found' }]
		] as const)('keeps the records of %s, page after page', async (_name, filters) => {
			await expectEveryPageToKeep(filters);
		});

		it('keeps nothing of an organization, a person, an action or an outcome that has no record', async () => {
			await expectEveryPageToKeep({ organization: 'nowhere' }, true);
			await expectEveryPageToKeep({ person: 'nobody@example.com' }, true);
			await expectEveryPageToKeep({ action: 'bridge.delete', outcome: 'failed' }, true);
			await expectEveryPageToKeep({ outcome: 'home tenant exists' }, true);
			await expectEveryPageToKeep({ outcome: 'revoked' }, true);
		});

		it('keeps the records that every filter keeps, page after page', async () => {
			const from = instantOf(2).toISOString();
			const to = instantOf(8).toISOString();

			await expectEveryPageToKeep({ organization: 'acme', person: 'ADAM@acme.example.com' });
			await expectEveryPageToKeep({
				organization: 'acme',
				person: 'adam@acme.example.com',
				action: 'allowlist.set'
			});
			await expectEveryPageToKeep({ person: 'command-line', action: 'tenants.set' });
			await expectEveryPageToKeep({ person: 'lena@linagora.example.com', outcome: 'invalid' });
			await expectEveryPageToKeep({ organization: 'globex', outcome: 'done', from });
			await expectEveryPageToKeep({ organization: 'acme', from, to });
			await expectEveryPageToKeep({
				person: 'adam@acme.example.com',
				action: 'connection.use',
				from,
				to: instantOf(9).toISOString()
			});
			await expectEveryPageToKeep({
				organization: 'acme',
				person: 'adam@acme.example.com',
				action: 'allowlist.set',
				outcome: 'done',
				from,
				to: new Date().toISOString()
			});
		});

		it("keeps a period's start and no later end, and its end and no earlier start, by the date of each change and not by the order they were written", async () => {
			// The record written last dates from before ten others, which the period tells apart.
			await expectEveryPageToKeep({ from: instantOf(5).toISOString() });
			await expectEveryPageToKeep({ to: instantOf(5).toISOString() });
			await expectEveryPageToKeep({
				from: instantOf(2).toISOString(),
				to: instantOf(5).toISOString()
			});
			await expectEveryPageToKeep(
				{ from: instantOf(8).toISOString(), to: instantOf(2).toISOString() },
				true
			);
			const late = written.at(-1);
			expect(late?.at.getTime()).toBeLessThan(instantOf(5).getTime());
			expect(await readEveryPage({ from: instantOf(5).toISOString() })).not.toContain(late?.id);
			expect(await readEveryPage({ to: instantOf(5).toISOString() })).toContain(late?.id);
		});

		it('takes the bounds of a period as instants: the start is in it and the end is not, in any offset', async () => {
			const target = written[BULK_RECORDS.length + 7];
			if (target === undefined) throw new Error('The world holds no such record');
			const only = { organization: 'acme', action: 'tenants.set' };
			// The same instant told as the wall clock of a zone shows it, ahead of UTC and behind it.
			const told = (instant: Date, hours: number): string => {
				const sign = hours < 0 ? '-' : '+';
				const wall = new Date(instant.getTime() + hours * 3_600_000).toISOString().slice(0, -1);
				return `${wall}${sign}${String(Math.abs(hours)).padStart(2, '0')}:00`;
			};
			const after = new Date(target.at.getTime() + 1);
			const before = new Date(target.at.getTime() - 1);
			const idsOf = async (filters: Filters): Promise<number[]> =>
				(await readPage(makeQuery({ ...only, ...filters }))).records.map(({ id }) => id);

			for (const hours of [0, 2, 14, -5, -12]) {
				expect(
					await idsOf({ from: told(target.at, hours) }),
					`from ${told(target.at, hours)}`
				).toContain(target.id);
				expect(await idsOf({ from: told(after, hours) })).not.toContain(target.id);
				expect(await idsOf({ to: told(target.at, hours) })).not.toContain(target.id);
				expect(await idsOf({ to: told(after, hours) })).toContain(target.id);
				expect(await idsOf({ from: told(before, hours), to: told(after, hours) })).toEqual([
					target.id
				]);
			}
		});

		it('takes an instant whose seconds are left out as the one that has them', async () => {
			// The minute that the instant of a record in the middle of the world falls in.
			const minute = new Date(Math.floor(instantOf(5).getTime() / 60_000) * 60_000);
			const withSeconds = `${minute.toISOString().slice(0, 16)}:00`;
			const withoutSeconds = withSeconds.slice(0, 16);
			const inParis = `${new Date(minute.getTime() + 3_600_000).toISOString().slice(0, 16)}+01:00`;

			for (const instant of [`${withoutSeconds}Z`, `${withSeconds}Z`, inParis]) {
				await expectEveryPageToKeep({ from: instant });
				await expectEveryPageToKeep({ to: instant });
			}
			expect(await readEveryPage({ from: `${withoutSeconds}Z` })).toEqual(
				await readEveryPage({ from: `${withSeconds}Z` })
			);
			expect(await readEveryPage({ to: inParis })).toEqual(
				await readEveryPage({ to: `${withSeconds}Z` })
			);
		});

		it('refuses a filter it does not know, a word it does not know, and an instant that tells no offset, and tells nothing of the query', async () => {
			const refused = [
				'?unknown=1',
				'?org=acme',
				'?page=2',
				'?organization=Not%20Valid',
				'?organization=',
				'?person=nobody',
				'?person=',
				'?person=linagora',
				'?person=Command-Line',
				'?person=adam@acme.example.com&person=lena@linagora.example.com',
				'?action=allowlist',
				'?action=',
				'?action=allowlist.set&action=tenants.set',
				'?outcome=ok',
				'?outcome=Done',
				'?outcome=',
				'?from=2026-12-18',
				'?from=2026-12-18T10:20:00',
				'?from=2026-12-18T10:20',
				'?from=2026-12-18T10Z',
				'?from=2026-12-18T10:20:00%2B0100',
				'?from=2026-12-18T10:20:00%2B01',
				'?from=yesterday',
				'?from=',
				'?to=2026-12-18',
				'?to=2026-12-18T10:20:00',
				'?to=1766053200',
				'?from=0000-01-01T00:00:00Z',
				'?from=9999-12-31T23:59:59-12:00',
				'?limit=0',
				'?limit=201',
				'?limit=ten',
				'?before=0',
				'?before=next'
			];

			for (const query of refused) {
				const answer = await callDashboard(`/trace${query}`);
				expect([query, answer.status, answer.body]).toEqual([query, 400, { error: 'invalid' }]);
			}
		});
	});

	describe('the people who acted', () => {
		it('lists each person once, in lowercase and in order, whatever the application and the capitals they acted with, and tells that the command line acted', async () => {
			const answer = await callDashboard('/trace/people');

			expect(answer).toMatchObject({
				status: 200,
				body: {
					people: [
						'adam@acme.example.com',
						'gus@globex.example.com',
						'lena@linagora.example.com',
						'old@linagora.example.com'
					],
					commandLine: true
				}
			});
		});

		it('refuses a parameter, since the list has none', async () => {
			for (const query of ['?limit=1', '?organization=acme', '?person=command-line', '?before=1']) {
				const answer = await callDashboard(`/trace/people${query}`);
				expect([query, answer.status, answer.body]).toEqual([query, 400, { error: 'invalid' }]);
			}
		});
	});

	describe('the admin API', () => {
		it('reads the trace as it always did: an address as it was written, neither the application nor the role, and none of the filters', async () => {
			const answer = await platform.callApi('GET', '/trace?limit=200');

			expect(answer.status).toBe(200);
			const { records } = answer.body as {
				records: { id: number; author: Record<string, unknown> }[];
			};
			const authorOf = (index: number) =>
				records.find(({ id }) => id === written[BULK_RECORDS.length + index]?.id)?.author;
			expect(authorOf(0)).toEqual({ kind: 'command-line' });
			expect(authorOf(2)).toEqual({
				kind: 'person',
				subject: 'subject-of-Adam@Acme.Example.com',
				email: 'Adam@Acme.Example.com'
			});
			expect(authorOf(4)).toEqual({
				kind: 'person',
				subject: null,
				email: 'adam@acme.example.com'
			});
			for (const filter of [
				'person=adam%40acme.example.com',
				'person=command-line',
				'action=allowlist.set',
				'outcome=done',
				'from=2026-12-18T10%3A20%3A00Z',
				'to=2026-12-18T10%3A20%3A00Z'
			]) {
				const refused = await platform.callApi('GET', `/trace?${filter}`);
				expect([filter, refused.status]).toEqual([filter, 400]);
				expect(refused.body).toMatchObject({
					error: 'invalid',
					issues: [{ path: expect.any(String) }]
				});
			}
		});
	});
});

describe('the people who acted, while the trace grows', () => {
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	const readPeople = async (): Promise<unknown> => {
		const answer = await callApplication(platform, '/dashboard/trace/people', {
			token: DASHBOARD_TOKEN
		});
		expect(answer.status).toBe(200);
		return answer.body;
	};

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: { PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN }
		});
	}, 300_000);

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		expect(failures).toEqual([]);
	});

	it('lists nobody and not the command line while the trace is empty, then the command line, then each person', async () => {
		expect(await readPeople()).toEqual({ people: [], commandLine: false });

		await saveTraceRecords(platform.databaseUrl, [
			{
				at: daysAgo(2),
				author: COMMAND_LINE_AUTHOR,
				organizationId: 'acme',
				action: 'bridge.create',
				outcome: 'done'
			}
		]);
		expect(await readPeople()).toEqual({ people: [], commandLine: true });

		await saveTraceRecords(platform.databaseUrl, [
			{
				at: daysAgo(1),
				author: LENA_AT_DASHBOARD,
				organizationId: 'acme',
				action: 'tenants.set',
				outcome: 'done'
			}
		]);
		expect(await readPeople()).toEqual({
			people: ['lena@linagora.example.com'],
			commandLine: true
		});
	});
});
