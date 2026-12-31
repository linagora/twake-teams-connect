import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

// The SSO gives each platform admin a subject that is not their address, so that a record that
// swapped the two would fail.
const ADA: FakePerson = {
	email: 'ada.admin@example.test',
	name: 'Ada Admin',
	subject: 'subject-of-ada'
};
const BOB: FakePerson = {
	email: 'bob.admin@example.test',
	name: 'Bob Admin',
	subject: 'subject-of-bob'
};
const OLIVE: FakePerson = { email: 'olive.other@example.test', name: 'Olive Other' };

// A record of the trace, as the console's API tells it.
interface TraceRecord {
	readonly id: number;
	readonly at: string;
	readonly author: { readonly kind: string; readonly subject?: string; readonly email?: string };
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
}

interface TracePage {
	readonly records: readonly TraceRecord[];
	readonly next: number | null;
}

describe("the console's trace", () => {
	let sso: FakeSso;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let ada: ConsoleSession;
	let bob: ConsoleSession;
	let olive: ConsoleSession;
	let client: ReturnType<typeof makeConsoleClient>;
	let silentUrl = '';

	const makeValues = (homeserverUrl: string) => ({
		serverName: 'east.example.test',
		homeserverUrl,
		twakeChatUrl: 'https://chat.east.example.test'
	});
	const readTrace = async (session: ConsoleSession, query = ''): Promise<TracePage> => {
		const answer = await session.call('GET', `/trace${query}`);
		expect([query, answer.status]).toEqual([query, 200]);
		return answer.body as TracePage;
	};

	beforeAll(async () => {
		sso = await startFakeSso();
		homeserver = await startFakeHomeserver();
		const silent = await startFakeHomeserver();
		silentUrl = silent.url;
		await silent.close();
		workplace = await startFakeWorkplace(
			new Map([['org-east', { chartVersion: CHART_VERSION, domain: 'east.example.test' }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email, BOB.email] }
		});
		client = makeConsoleClient(platform, sso);
		ada = client.signIn(ADA);
		bob = client.signIn(BOB);
		olive = client.signIn(OLIVE);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('answers platform admins alone', async () => {
		const withoutToken = await client.callWithoutToken('GET', '/trace');
		const outsider = await olive.call('GET', '/trace');
		const admin = await bob.call('GET', '/trace');

		expect(withoutToken.status).toBe(401);
		expect(withoutToken.headers.get('www-authenticate')).toBe('Bearer');
		expect(outsider.status).toBe(403);
		expect(outsider.body).toEqual({ error: 'forbidden' });
		expect(admin.status).toBe(200);
		expect(admin.body).toEqual({ records: [], next: null });
	});

	it("reads the changes the console made, newest first, each with the person who made it, beside the command line's", async () => {
		const refusedByAda = await ada.call('POST', '/organizations/org-east/bridge', {
			serverName: 'not a server name'
		});
		const notFoundForBob = await bob.call(
			'POST',
			'/organizations/org-nowhere/bridge',
			makeValues(homeserver.url)
		);
		const failedForAda = await ada.call(
			'POST',
			'/organizations/org-east/bridge',
			makeValues(silentUrl)
		);
		const refusedFromCommandLine = await platform.callApi('POST', '/bridges', { nothing: true });

		expect([
			refusedByAda.status,
			notFoundForBob.status,
			failedForAda.status,
			refusedFromCommandLine.status
		]).toEqual([400, 404, 502, 400]);
		const { records } = await readTrace(bob, '?limit=4');
		expect(
			records.map(({ author, organizationId, action, targets, outcome, step, reason }) => ({
				author,
				organizationId,
				action,
				targets,
				outcome,
				step,
				reason
			}))
		).toEqual([
			{
				author: { kind: 'command-line' },
				organizationId: null,
				action: 'bridge.create',
				targets: [],
				outcome: 'invalid',
				step: null,
				reason: null
			},
			{
				author: { kind: 'person', subject: ADA.subject, email: ADA.email },
				organizationId: 'org-east',
				action: 'bridge.create',
				targets: [],
				outcome: 'failed',
				step: 'homeserver',
				reason: 'The homeserver did not answer (ECONNREFUSED)'
			},
			{
				author: { kind: 'person', subject: BOB.subject, email: BOB.email },
				organizationId: 'org-nowhere',
				action: 'bridge.create',
				targets: [],
				outcome: 'not found',
				step: null,
				reason: null
			},
			{
				author: { kind: 'person', subject: ADA.subject, email: ADA.email },
				organizationId: 'org-east',
				action: 'bridge.create',
				targets: [],
				outcome: 'invalid',
				step: null,
				reason: null
			}
		]);
		// Newest first, by the order the records were written in and by the time each carries.
		expect(records.map(({ id }) => id)).toEqual(records.map(({ id }) => id).sort((a, b) => b - a));
		expect(records.every(({ at }) => new Date(at).toISOString() === at)).toBe(true);
		const times = records.map(({ at }) => Date.parse(at));
		expect(times).toEqual([...times].sort((a, b) => b - a));
	}, 300_000);

	it('tells the bridge a creation made by its id, and none of the values the person typed nor the token they signed in with', async () => {
		const created = await ada.call(
			'POST',
			'/organizations/org-east/bridge',
			makeValues(`${homeserver.url}/corrected`)
		);

		expect(created.status).toBe(201);
		const { bridge } = created.body as { bridge: { id: string } };
		const { records } = await readTrace(ada, '?limit=200');
		expect(records[0]).toMatchObject({
			author: { kind: 'person', subject: ADA.subject, email: ADA.email },
			organizationId: 'org-east',
			action: 'bridge.create',
			targets: [{ kind: 'bridge', id: bridge.id, change: 'added' }],
			outcome: 'done',
			step: null,
			reason: null
		});
		const told = JSON.stringify(records);
		for (const typed of [
			ada.accessToken,
			bob.accessToken,
			'east.example.test',
			'http://',
			'https://'
		]) {
			expect([typed, told.includes(typed)]).toEqual([typed, false]);
		}
	}, 300_000);

	it("records a refusal that a person meets again and again once, and another person's, or one for another thing, as its own", async () => {
		const before = (await readTrace(ada, '?limit=200')).records.length;
		const refuse = async (session: ConsoleSession, organization: string): Promise<number> =>
			(await session.call('POST', `/organizations/${organization}/bridge`, {})).status;

		const statuses = [
			await refuse(ada, 'org-repeat'),
			await refuse(ada, 'org-repeat'),
			await refuse(ada, 'org-repeat'),
			await refuse(bob, 'org-repeat'),
			await refuse(ada, 'org-repeat-too')
		];

		expect(statuses).toEqual([400, 400, 400, 400, 400]);
		const { records } = await readTrace(ada, '?limit=200');
		expect(records.length - before).toBe(3);
		expect(
			records
				.slice(0, 3)
				.map(({ author, organizationId, outcome }) => [author.email, organizationId, outcome])
		).toEqual([
			[ADA.email, 'org-repeat-too', 'invalid'],
			[BOB.email, 'org-repeat', 'invalid'],
			[ADA.email, 'org-repeat', 'invalid']
		]);
	}, 300_000);

	it('reads the trace a page at a time, for every organization or for one, and refuses a query it does not know', async () => {
		// Refusals are the cheapest changes to make: three organizations for each of two people, since a
		// person's repeat of a refusal is recorded once.
		for (const organization of ['org-east', 'org-north', 'org-south']) {
			await ada.call('POST', `/organizations/${organization}/bridge`, {});
		}
		for (const organization of ['org-west', 'org-lake', 'org-hill']) {
			await bob.call('POST', `/organizations/${organization}/bridge`, {});
		}
		const everything = (await readTrace(ada, '?limit=200')).records;
		let page = await readTrace(ada, '?limit=3');
		const pages = [page];
		while (page.next !== null) {
			page = await readTrace(ada, `?limit=3&before=${page.next}`);
			pages.push(page);
		}
		const ofEast = (await readTrace(ada, '?organization=org-east&limit=200')).records;

		expect(pages.length).toBeGreaterThan(1);
		expect(pages.slice(0, -1).map(({ records }) => records.length)).toEqual(
			pages.slice(0, -1).map(() => 3)
		);
		expect(pages.at(-1)?.next).toBeNull();
		expect(pages.flatMap(({ records }) => records)).toEqual(everything);
		expect(ofEast.length).toBeGreaterThan(1);
		expect(ofEast).toEqual(
			everything.filter(({ organizationId }) => organizationId === 'org-east')
		);
		const ofWest = (await readTrace(ada, '?organization=org-west')).records;
		expect(ofWest.map(({ author }) => author)).toEqual([
			{ kind: 'person', subject: BOB.subject, email: BOB.email }
		]);
		expect((await readTrace(ada, '?organization=org-nothing')).records).toEqual([]);
		for (const query of [
			'?limit=0',
			'?limit=201',
			'?limit=ten',
			'?before=0',
			'?before=next',
			// Past the integers that a cursor holds exactly: the largest id of 64 bits, and the one after.
			'?before=9223372036854775807',
			'?before=9223372036854775808',
			'?organization=Org%20East',
			'?org=org-east',
			'?page=2',
			// The filters of the Twake dashboard's trace are the dashboard's alone.
			'?person=adam%40acme.example.com',
			'?action=allowlist.set',
			'?outcome=done',
			'?from=2026-12-18T10%3A20%3A00Z',
			'?to=2026-12-18T10%3A20%3A00Z'
		]) {
			const answer = await ada.call('GET', `/trace${query}`);
			expect([query, answer.status]).toEqual([query, 400]);
			expect(answer.body).toMatchObject({
				error: 'invalid',
				issues: [{ path: expect.any(String) }]
			});
		}
	}, 300_000);
});
