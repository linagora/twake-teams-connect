import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization as FakeDirectoryOrganization,
	type FakeUser
} from './harness/fake-ldap-rest.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { deleteLinks, refuseConnections, saveBridgeLink } from './harness/postgres.js';

// How long the platform keeps what the directory told it, in seconds: short enough for a test to
// wait it out.
const CACHE_SECONDS = 2;
const WAITING = 'waiting for its home tenant';

const SERVER_NAME = 'acme.example.test';
const ORGANIZATION = 'acme';
// An organization whose bridge waits for its home tenant, and one that has no bridge.
const WAITING_ORGANIZATION = 'globex';
const BRIDGELESS_ORGANIZATION = 'initech';

// The organizations' admins, who sign in, a platform admin, and someone the directory lists in no
// role.
const OLGA: FakePerson = { email: 'olga@acme.example.test', name: 'Olga Owner' };
const GINA: FakePerson = { email: 'gina@globex.example.test', name: 'Gina Globex' };
const IVAN: FakePerson = { email: 'ivan@initech.example.test', name: 'Ivan Initech' };
const MIA: FakePerson = { email: 'mia@acme.example.test', name: 'Mia Member' };
const PLATFORM_ADMIN: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };

// The tenants the organization's bridge holds.
const HOME = { id: randomUUID(), name: 'Acme Home', emailDomains: [SERVER_NAME] };
const PARTNER = {
	id: randomUUID(),
	name: 'Initech Partners',
	emailDomains: ['initech.example.test']
};
const TENANTS = { home: HOME, partners: [PARTNER] };

// The people of Acme Industries in Twake Workplace's directory. Rob's address is not built on his
// uid: his Matrix account is the address's local part, as Twake Chat's Synapse names it from the
// single sign-on's subject, which is the address (docs/decisions.md).
const ACME_USERS: readonly FakeUser[] = [
	{ uid: 'olga', displayName: 'Olga Owner', mail: OLGA.email, role: 'owner' },
	{ uid: 'adam', displayName: 'Adam Admin', mail: 'adam@acme.example.test', role: 'admin' },
	{ uid: 'mia', displayName: 'Mia Member', mail: MIA.email, role: 'member' },
	{ uid: 'rob', displayName: 'Rob Brown', mail: 'robert.brown@acme.example.test', role: 'member' },
	{
		uid: 'dana',
		displayName: 'Dana Disabled',
		mail: 'dana@acme.example.test',
		role: 'member',
		disabled: true
	},
	{ uid: 'moe', displayName: 'Moe Moderator', mail: 'moe@acme.example.test', role: 'moderator' },
	{ uid: 'nameless', mail: 'nameless@acme.example.test', role: 'member' },
	// A technical account, which the directory leaves out of its lists.
	{
		uid: 'robot',
		displayName: 'Robot',
		mail: 'robot@acme.example.test',
		role: 'member',
		technical: true
	}
];
// Twelve more, so that a search for them takes two pages.
const CROWD: readonly FakeUser[] = Array.from({ length: 12 }, (_, index) => {
	const number = String(index + 1).padStart(2, '0');
	return {
		uid: `crowd${number}`,
		displayName: `Crowd Member ${number}`,
		mail: `crowd${number}@acme.example.test`,
		role: 'member'
	};
});

const DIRECTORY: readonly FakeDirectoryOrganization[] = [
	{
		id: ORGANIZATION,
		name: 'Acme Industries',
		domain: SERVER_NAME,
		users: [...ACME_USERS, ...CROWD]
	},
	{
		id: WAITING_ORGANIZATION,
		name: 'Globex',
		domain: 'globex.example.test',
		users: [{ uid: 'gina', displayName: GINA.name, mail: GINA.email, role: 'owner' }]
	},
	{
		id: BRIDGELESS_ORGANIZATION,
		name: 'Initech',
		domain: 'initech.example.test',
		users: [{ uid: 'ivan', displayName: IVAN.name, mail: IVAN.email, role: 'owner' }]
	}
];

// The bridge's allowlist: Mia's address is the one her guest account carries in the partner tenant,
// nobody of the directory has the account `@leaver`, whose person left the organization, and the
// account `@j` is too short for the directory to be searched for.
const ENTRIES = [
	{
		matrixUserId: `@adam:${SERVER_NAME}`,
		email: 'adam@acme.example.test',
		tenants: [HOME.name, PARTNER.name]
	},
	{
		matrixUserId: `@mia:${SERVER_NAME}`,
		email: 'mia.guest@initech.example.test',
		tenants: [PARTNER.name]
	},
	{
		matrixUserId: `@robert.brown:${SERVER_NAME}`,
		email: 'robert.brown@acme.example.test',
		tenants: [HOME.name]
	},
	{ matrixUserId: `@dana:${SERVER_NAME}`, email: 'dana@acme.example.test', tenants: [HOME.name] },
	{
		matrixUserId: `@leaver:${SERVER_NAME}`,
		email: 'leaver@acme.example.test',
		tenants: [HOME.name]
	},
	{ matrixUserId: `@j:${SERVER_NAME}`, email: 'j@acme.example.test', tenants: [HOME.name] }
];

describe("the console's allowlist, kept from the organization's directory", () => {
	let sso: FakeSso;
	let homeserver: FakeHomeserver;
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let client: ReturnType<typeof makeConsoleClient>;
	let olga: ConsoleSession;
	let bridgeId = '';

	beforeAll(async () => {
		sso = await startFakeSso();
		homeserver = await startFakeHomeserver();
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }],
				[WAITING_ORGANIZATION, { chartVersion: CHART_VERSION, domain: 'globex.example.test' }],
				[BRIDGELESS_ORGANIZATION, { chartVersion: CHART_VERSION, domain: 'initech.example.test' }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [PLATFORM_ADMIN.email], ldapRest: directory },
			settings: { LDAP_REST_CACHE_SECONDS: String(CACHE_SECONDS) }
		});
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`,
			tenants: TENANTS
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { id: string }).id;
		const listed = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, ENTRIES);
		expect(listed.status).toBe(200);
		// Globex's bridge has no tenants yet: it waits for its home tenant.
		const waiting = await platform.callApi('POST', '/bridges', {
			organizationId: WAITING_ORGANIZATION,
			serverName: 'globex.example.test',
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.globex.example.test'
		});
		expect(waiting.status).toBe(201);
		client = makeConsoleClient(platform, sso);
		olga = client.signIn(OLGA);
	}, 300_000);

	afterEach(() => {
		directory.setAvailable(true);
		// Whatever the directory handed out of its entries, the platform logs none.
		for (const secret of directory.secrets) platform.logGuard.addCanary(secret);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await directory?.close();
		await workplace?.close();
		await homeserver?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	describe('the allowlist', () => {
		const notMade = { state: 'not made' };
		const homeLink = { id: HOME.id, name: HOME.name, link: notMade };
		const partnerLink = { id: PARTNER.id, name: PARTNER.name, link: notMade };

		it("tells an organization admin each entry's person, tenants and links, in the bridge's order, and whom the directory no longer lists", async () => {
			const answer = await olga.call('GET', `/organizations/${ORGANIZATION}/allowlist`);

			expect(answer.status).toBe(200);
			expect(answer.body).toEqual({
				bridge: { state: 'running' },
				tenants: {
					home: { ...HOME, setup: 'byHand' },
					partners: [{ ...PARTNER, setup: 'byHand' }]
				},
				directory: 'available',
				entries: [
					{
						matrixUserId: `@adam:${SERVER_NAME}`,
						email: 'adam@acme.example.test',
						person: {
							state: 'listed',
							displayName: 'Adam Admin',
							mail: 'adam@acme.example.test',
							status: 'active'
						},
						tenants: [homeLink, partnerLink]
					},
					{
						matrixUserId: `@mia:${SERVER_NAME}`,
						email: 'mia.guest@initech.example.test',
						person: {
							state: 'listed',
							displayName: 'Mia Member',
							mail: 'mia@acme.example.test',
							status: 'active'
						},
						tenants: [partnerLink]
					},
					{
						matrixUserId: `@robert.brown:${SERVER_NAME}`,
						email: 'robert.brown@acme.example.test',
						person: {
							state: 'listed',
							displayName: 'Rob Brown',
							mail: 'robert.brown@acme.example.test',
							status: 'active'
						},
						tenants: [homeLink]
					},
					{
						matrixUserId: `@dana:${SERVER_NAME}`,
						email: 'dana@acme.example.test',
						person: {
							state: 'listed',
							displayName: 'Dana Disabled',
							mail: 'dana@acme.example.test',
							status: 'disabled'
						},
						tenants: [homeLink]
					},
					{
						matrixUserId: `@leaver:${SERVER_NAME}`,
						email: 'leaver@acme.example.test',
						person: { state: 'not listed' },
						tenants: [homeLink]
					},
					{
						matrixUserId: `@j:${SERVER_NAME}`,
						email: 'j@acme.example.test',
						person: { state: 'unknown' },
						tenants: [homeLink]
					}
				]
			});
			expect(answer.headers.get('cache-control')).toBe('no-store');
		});

		it("tells, for each tenant of an entry, whether the person's link is made, broken since a time, or not made", async () => {
			const database = `teamsconnect_${bridgeId}`;
			const adminUrl = inject('postgresAdminUrl');
			const adam = `@adam:${SERVER_NAME}`;
			const brokenAt = new Date('2026-12-12T14:03:00.000Z');
			await saveBridgeLink(platform, adminUrl, bridgeId, {
				matrixUserId: adam,
				tenantId: HOME.id,
				kind: 'licensed',
				teamsUserId: randomUUID(),
				brokenAt: null
			});
			await saveBridgeLink(platform, adminUrl, bridgeId, {
				matrixUserId: adam,
				tenantId: PARTNER.id,
				kind: 'guest',
				teamsUserId: randomUUID(),
				brokenAt
			});

			let answer;
			try {
				answer = await olga.call('GET', `/organizations/${ORGANIZATION}/allowlist`);
			} finally {
				await deleteLinks(adminUrl, database, adam);
			}

			const { entries } = answer.body as {
				entries: { matrixUserId: string; tenants: unknown }[];
			};
			expect(answer.status).toBe(200);
			expect(entries.find((entry) => entry.matrixUserId === adam)?.tenants).toEqual([
				{ id: HOME.id, name: HOME.name, link: { state: 'made', otherAddress: null } },
				{
					id: PARTNER.id,
					name: PARTNER.name,
					link: { state: 'broken', brokenAt: brokenAt.toISOString() }
				}
			]);
			expect(
				entries
					.filter((entry) => entry.matrixUserId !== adam)
					.flatMap((entry) => entry.tenants as { link: unknown }[])
					.map(({ link }) => link)
			).toEqual(Array.from({ length: 5 }, () => notMade));
		});

		it('reads the directory for each person of the allowlist with a search for them, and keeps its answer a few seconds', async () => {
			await sleep((CACHE_SECONDS + 1) * 1_000);
			const before = directory.requests.length;

			await olga.call('GET', `/organizations/${ORGANIZATION}/allowlist`);
			const first = directory.requests.slice(before);
			await olga.call('GET', `/organizations/${ORGANIZATION}/allowlist`);

			// One search for each of the five people whom the directory can be searched for, and none that
			// lists the organization's people whole; the second read asks nothing more.
			const searches = first.filter(({ path }) => path.endsWith('/users'));
			expect(searches.every(({ method }) => method === 'GET')).toBe(true);
			expect(searches.map(({ query }) => query['search']).toSorted()).toEqual(
				['adam', 'dana', 'leaver', 'mia', 'robert.brown'].toSorted()
			);
			expect(directory.requests.length - before).toBe(first.length);
		});

		it('names no one and flags no one while the directory does not answer, and shows the entries and their links all the same', async () => {
			await sleep((CACHE_SECONDS + 1) * 1_000);
			directory.setAvailable(false);

			const answer = await client
				.signIn(PLATFORM_ADMIN)
				.call('GET', `/organizations/${ORGANIZATION}/allowlist`);

			const { directory: state, entries } = answer.body as {
				directory: string;
				entries: { matrixUserId: string; person: unknown }[];
			};
			expect(answer.status).toBe(200);
			expect(state).toBe('unavailable');
			expect(entries.map(({ matrixUserId }) => matrixUserId)).toEqual(
				ENTRIES.map(({ matrixUserId }) => matrixUserId)
			);
			expect(entries.map(({ person }) => person)).toEqual(
				ENTRIES.map(() => ({ state: 'unknown' }))
			);
		});

		it('names no one and flags no one when the directory does not know the organization, and finds no one to add either', async () => {
			await sleep((CACHE_SECONDS + 1) * 1_000);
			directory.setDirectory(DIRECTORY.filter(({ id }) => id !== ORGANIZATION));
			const platformAdmin = client.signIn(PLATFORM_ADMIN);

			let read;
			let search;
			try {
				read = await platformAdmin.call('GET', `/organizations/${ORGANIZATION}/allowlist`);
				search = await platformAdmin.call('GET', `/organizations/${ORGANIZATION}/directory?q=adam`);
			} finally {
				directory.setDirectory(DIRECTORY);
				await sleep((CACHE_SECONDS + 1) * 1_000);
			}

			const { directory: state, entries } = read.body as {
				directory: string;
				entries: { person: unknown }[];
			};
			expect(read.status).toBe(200);
			expect(state).toBe('unknown');
			expect(entries.map(({ person }) => person)).toEqual(
				ENTRIES.map(() => ({ state: 'unknown' }))
			);
			expect(search).toMatchObject({ status: 404, body: { error: 'not found' } });
		}, 30_000);

		it('tells a bridge that waits for its home tenant, whose allowlist is empty, and an organization that has no bridge', async () => {
			const waiting = await client
				.signIn(GINA)
				.call('GET', `/organizations/${WAITING_ORGANIZATION}/allowlist`);
			const none = await client
				.signIn(IVAN)
				.call('GET', `/organizations/${BRIDGELESS_ORGANIZATION}/allowlist`);

			expect(waiting).toMatchObject({
				status: 200,
				body: {
					bridge: { state: WAITING },
					tenants: { home: null, partners: [] },
					entries: []
				}
			});
			expect(none).toMatchObject({
				status: 200,
				body: { bridge: null, tenants: { home: null, partners: [] }, entries: [] }
			});
		});
	});

	describe("the organization's people", () => {
		const search = (
			session: ConsoleSession,
			text: string,
			page?: number,
			organization = ORGANIZATION
		) =>
			session.call(
				'GET',
				`/organizations/${organization}/directory?q=${encodeURIComponent(text)}${
					page === undefined ? '' : `&page=${String(page)}`
				}`
			);

		it('finds the people whom a search matches by name or address, each with the Matrix account their entry would name and whether it is on the allowlist', async () => {
			const byName = await search(olga, 'brown');
			const byAddress = await search(olga, 'moe@acme');
			const disabled = await search(olga, 'dana');

			expect(byName).toMatchObject({
				status: 200,
				body: {
					people: [
						{
							matrixUserId: `@robert.brown:${SERVER_NAME}`,
							displayName: 'Rob Brown',
							mail: 'robert.brown@acme.example.test',
							status: 'active',
							onAllowlist: true
						}
					],
					page: 1,
					hasNextPage: false
				}
			});
			expect(byAddress.body).toMatchObject({
				people: [
					{
						matrixUserId: `@moe:${SERVER_NAME}`,
						displayName: 'Moe Moderator',
						onAllowlist: false
					}
				]
			});
			expect(disabled.body).toMatchObject({
				people: [{ matrixUserId: `@dana:${SERVER_NAME}`, status: 'disabled', onAllowlist: true }]
			});
			expect(byName.headers.get('cache-control')).toBe('no-store');
		});

		it('says what a person is by their uid when the directory gives no display name, and no more of them', async () => {
			const answer = await search(olga, 'nameless');

			const { people } = answer.body as { people: Record<string, unknown>[] };
			expect(people).toEqual([
				{
					matrixUserId: `@nameless:${SERVER_NAME}`,
					displayName: 'nameless',
					mail: 'nameless@acme.example.test',
					status: 'active',
					onAllowlist: false
				}
			]);
			// Whatever else the directory holds of its people, key material included, stays there.
			expect(JSON.stringify(answer.body)).not.toMatch(/key|salt|recovery|\+33/i);
			for (const secret of directory.secrets) {
				expect(JSON.stringify(answer.body)).not.toContain(secret);
			}
		});

		it('searches the directory a page at a time, and never reads the organization whole, not even for a technical account', async () => {
			const before = directory.requests.length;

			const first = await search(olga, 'crowd');
			const second = await search(olga, 'crowd', 2);
			const robot = await search(olga, 'robot');

			const names = (answer: { body: unknown }): string[] =>
				(answer.body as { people: { displayName: string }[] }).people.map(
					({ displayName }) => displayName
				);
			expect(names(first)).toEqual(
				Array.from(
					{ length: 10 },
					(_, index) => `Crowd Member ${String(index + 1).padStart(2, '0')}`
				)
			);
			expect(first.body).toMatchObject({ page: 1, hasNextPage: true });
			expect(names(second)).toEqual(['Crowd Member 11', 'Crowd Member 12']);
			expect(second.body).toMatchObject({ page: 2, hasNextPage: false });
			expect(names(robot)).toEqual([]);
			const searches = directory.requests
				.slice(before)
				.filter(({ path }) => path.endsWith('/users'));
			expect(searches.map(({ query }) => [query['search'], query['page'], query['limit']])).toEqual(
				[
					['crowd', '1', '10'],
					['crowd', '2', '10'],
					['robot', '1', '10']
				]
			);
		});

		it('refuses a search of fewer than two characters, and a page that is none', async () => {
			const before = directory.requests.length;

			const answers = [
				await olga.call('GET', `/organizations/${ORGANIZATION}/directory`),
				await search(olga, 'a'),
				await search(olga, '   '),
				await search(olga, 'adam', 0),
				await olga.call('GET', `/organizations/${ORGANIZATION}/directory?q=adam&page=two`),
				await olga.call('GET', `/organizations/${ORGANIZATION}/directory?q=adam&sort=name`)
			];

			expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 400, 400, 400]);
			expect(answers[0]?.body).toEqual({ error: 'invalid' });
			expect(
				directory.requests.slice(before).filter(({ path }) => path.endsWith('/users'))
			).toEqual([]);
		});

		it('says so when the directory does not answer, and when the organization has no bridge to name accounts for', async () => {
			directory.setAvailable(false);
			const unavailable = await client
				.signIn(PLATFORM_ADMIN)
				.call('GET', `/organizations/${ORGANIZATION}/directory?q=adam`);
			directory.setAvailable(true);
			const bridgeless = await search(
				client.signIn(IVAN),
				'ivan',
				undefined,
				BRIDGELESS_ORGANIZATION
			);

			expect(unavailable).toMatchObject({ status: 503, body: { error: 'unavailable' } });
			expect(bridgeless).toMatchObject({ status: 404, body: { error: 'not found' } });
		});
	});

	// What the admin API tells of the bridge's settings and the platform's trace, which the console's
	// changes go through and are recorded in.
	const readBridgeAllowlist = async (): Promise<unknown> => {
		const answer = await platform.callApi('GET', `/bridges/${bridgeId}`);
		return (answer.body as { allowlist: unknown }).allowlist;
	};
	const countStarts = (): number => platform.findBridgeStarts(bridgeId).length;
	interface TracedChange {
		readonly action: string;
		readonly author: unknown;
		readonly organizationId: string | null;
		readonly outcome: string;
		readonly step: string | null;
		readonly targets: readonly { kind: string; id: string; change: string | null }[];
	}
	const readTrace = async (): Promise<TracedChange[]> => {
		const answer = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
		return (answer.body as { records: TracedChange[] }).records.filter(
			({ action }) => action === 'allowlist.set'
		);
	};
	// The records that a change made after the first `count` ones, newest first.
	const readTraceSince = async (count: number): Promise<TracedChange[]> => {
		const records = await readTrace();
		return records.slice(0, records.length - count);
	};
	const putEntry = (session: ConsoleSession, matrixUserId: string, body: unknown) =>
		session.call(
			'PUT',
			`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(matrixUserId)}`,
			body
		);
	const deleteEntry = (session: ConsoleSession, matrixUserId: string) =>
		session.call(
			'DELETE',
			`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(matrixUserId)}`
		);
	const MOE = `@moe:${SERVER_NAME}`;
	const OLGA_AUTHOR = { kind: 'person', subject: OLGA.email, email: OLGA.email };

	describe('adding a person, and changing and removing an entry', () => {
		it('adds a person the directory lists with the defaults, their address and every tenant, applies it by starting the bridge again, and records it with the admin as author', async () => {
			const starts = countStarts();
			const sent = Date.now();

			const answer = await putEntry(olga, MOE, {});

			const { appliedAt } = answer.body as { appliedAt: string };
			expect(answer).toMatchObject({ status: 200, body: { changed: true } });
			// Answered once the bridge runs with the new allowlist, so that the time is when it applies it.
			expect(Date.parse(appliedAt)).toBeGreaterThanOrEqual(sent);
			expect(Date.parse(appliedAt)).toBeLessThanOrEqual(Date.now());
			expect(countStarts()).toBe(starts + 1);
			expect(await readBridgeAllowlist()).toEqual([
				...ENTRIES,
				{
					matrixUserId: MOE,
					email: 'moe@acme.example.test',
					tenants: [HOME.name, PARTNER.name]
				}
			]);
			const [record] = await readTrace();
			expect(record).toMatchObject({
				author: OLGA_AUTHOR,
				organizationId: ORGANIZATION,
				outcome: 'done',
				targets: [
					{ kind: 'bridge', id: bridgeId, change: 'changed' },
					{ kind: 'matrix-user', id: MOE, change: 'added' }
				]
			});
		}, 120_000);

		it("changes an entry's address and tenants, and keeps what the request leaves out, as a platform admin does for an organization admin", async () => {
			const platformAdmin = client.signIn(PLATFORM_ADMIN);

			const changed = await putEntry(platformAdmin, MOE, {
				email: 'moe.guest@initech.example.test',
				tenantIds: [PARTNER.id]
			});
			const addressKept = await putEntry(platformAdmin, MOE, { tenantIds: [HOME.id, PARTNER.id] });
			const tenantsKept = await putEntry(platformAdmin, MOE, { email: 'moe@acme.example.test' });

			expect([changed.status, addressKept.status, tenantsKept.status]).toEqual([200, 200, 200]);
			expect((await readBridgeAllowlist()) as unknown[]).toContainEqual({
				matrixUserId: MOE,
				email: 'moe@acme.example.test',
				tenants: [HOME.name, PARTNER.name]
			});
			const [latest, middle, first] = await readTrace();
			expect(first).toMatchObject({
				author: { kind: 'person', email: PLATFORM_ADMIN.email },
				outcome: 'done',
				targets: [
					{ kind: 'bridge', id: bridgeId, change: 'changed' },
					{ kind: 'matrix-user', id: MOE, change: 'changed' }
				]
			});
			expect([middle?.outcome, latest?.outcome]).toEqual(['done', 'done']);
		}, 120_000);

		it('loses no change when two admins add two people at once, since each entry is read and written in the bridge’s turn', async () => {
			const starts = countStarts();
			const platformAdmin = client.signIn(PLATFORM_ADMIN);
			const people = [`@nameless:${SERVER_NAME}`, `@crowd01:${SERVER_NAME}`];

			const answers = await Promise.all([
				putEntry(olga, people[0] ?? '', {}),
				putEntry(platformAdmin, people[1] ?? '', {})
			]);

			expect(answers.map(({ status }) => status)).toEqual([200, 200]);
			const listed = ((await readBridgeAllowlist()) as { matrixUserId: string }[]).map(
				({ matrixUserId }) => matrixUserId
			);
			expect(listed).toEqual(expect.arrayContaining(people));
			expect(countStarts()).toBe(starts + 2);
		}, 120_000);

		it('answers a change that changes nothing at once, saying so, without starting the bridge again', async () => {
			const starts = countStarts();

			const answer = await putEntry(olga, MOE, {
				email: 'moe@acme.example.test',
				tenantIds: [HOME.id, PARTNER.id]
			});

			expect(answer).toMatchObject({ status: 200, body: { changed: false } });
			expect(answer.body).not.toHaveProperty('appliedAt');
			expect(countStarts()).toBe(starts);
		});

		it('refuses what the bridge would refuse, with the reason in a word the console words itself, and leaves the bridge as it is', async () => {
			const starts = countStarts();
			const before = await readBridgeAllowlist();
			const recorded = (await readTrace()).length;
			const refusals: [unknown, string][] = [
				[{ email: 'adam@acme.example.test' }, 'email taken'],
				[{ email: 'not an address' }, 'invalid email'],
				[{ tenantIds: [] }, 'no tenant'],
				[{ tenantIds: [randomUUID()] }, 'unknown tenant']
			];

			const answers = [];
			for (const [body] of refusals) answers.push(await putEntry(olga, MOE, body));

			expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 400]);
			expect(answers.map(({ body }) => body)).toEqual(
				refusals.map(([, code]) => ({ error: 'invalid', issues: [{ code }] }))
			);
			expect(countStarts()).toBe(starts);
			expect(await readBridgeAllowlist()).toEqual(before);
			// The four refusals say the same to the trace, which holds one record of them.
			expect((await readTraceSince(recorded)).map(({ outcome }) => outcome)).toEqual(['invalid']);
		});

		it('refuses a body that is not an entry, and an account of another server, which the bridge acts for none of', async () => {
			const answers = [
				await putEntry(olga, MOE, { colour: 'red' }),
				await putEntry(olga, MOE, { email: 5 }),
				await putEntry(olga, '@moe:elsewhere.example', {
					email: 'moe.elsewhere@acme.example.test'
				}),
				await putEntry(olga, 'moe', {})
			];

			expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 422]);
			expect(answers.map(({ body }) => body)).toEqual([
				{ error: 'invalid', issues: [{ code: 'malformed' }] },
				{ error: 'invalid', issues: [{ code: 'malformed' }] },
				{ error: 'invalid', issues: [{ code: 'foreign account' }] },
				{ error: 'not listed' }
			]);
		});

		it('refuses to add a person the directory does not list, as one it cannot search for and as one it never had', async () => {
			const starts = countStarts();
			const recorded = (await readTrace()).length;
			// A platform admin asks: the refusals of Olga's that say the same are held by the trace already.
			const platformAdmin = client.signIn(PLATFORM_ADMIN);

			const answers = [
				await putEntry(platformAdmin, `@q:${SERVER_NAME}`, {}),
				await putEntry(platformAdmin, `@nobody:${SERVER_NAME}`, {})
			];

			expect(answers.map(({ status, body }) => [status, body])).toEqual([
				[422, { error: 'not listed' }],
				[422, { error: 'not listed' }]
			]);
			expect(countStarts()).toBe(starts);
			// The two refusals say the same to the trace, whoever the person was, which holds one record of them.
			expect((await readTraceSince(recorded)).map(({ outcome }) => outcome)).toEqual(['invalid']);
		});

		it('refuses to add a person while the directory does not answer, since it cannot tell the person is listed', async () => {
			await sleep((CACHE_SECONDS + 1) * 1_000);
			directory.setAvailable(false);

			const answer = await putEntry(client.signIn(PLATFORM_ADMIN), `@crowd02:${SERVER_NAME}`, {});

			expect(answer).toMatchObject({ status: 503, body: { error: 'unavailable' } });
			const [record] = await readTrace();
			expect(record).toMatchObject({ outcome: 'failed', step: 'directory' });
		}, 30_000);

		it('changes the entry of a person the directory no longer lists, or cannot search for, even while the directory does not answer, since the entry is on the allowlist', async () => {
			const starts = countStarts();
			// A platform admin, whom the scope checks without the directory: the roles of an organization's
			// admin are read from it.
			const platformAdmin = client.signIn(PLATFORM_ADMIN);
			directory.setAvailable(false);

			const answers = [
				await putEntry(platformAdmin, `@leaver:${SERVER_NAME}`, {
					tenantIds: [HOME.id, PARTNER.id]
				}),
				await putEntry(platformAdmin, `@j:${SERVER_NAME}`, { tenantIds: [PARTNER.id] })
			];

			expect(
				answers.map(({ status, body }) => [status, (body as { changed: boolean }).changed])
			).toEqual([
				[200, true],
				[200, true]
			]);
			expect(countStarts()).toBe(starts + 2);
			const allowlist = (await readBridgeAllowlist()) as {
				matrixUserId: string;
				tenants: string[];
			}[];
			expect(
				allowlist.find(({ matrixUserId }) => matrixUserId === `@leaver:${SERVER_NAME}`)
			).toMatchObject({
				tenants: [HOME.name, PARTNER.name]
			});
			expect(
				allowlist.find(({ matrixUserId }) => matrixUserId === `@j:${SERVER_NAME}`)
			).toMatchObject({
				tenants: [PARTNER.name]
			});
			expect((await readTrace()).slice(0, 2).map(({ outcome }) => outcome)).toEqual([
				'done',
				'done'
			]);
		}, 120_000);

		it("does not set again an entry that another change took away while this one waited for the bridge's turn", async () => {
			const platformAdmin = client.signIn(PLATFORM_ADMIN);
			const account = `@crowd02:${SERVER_NAME}`;
			const other = `@crowd03:${SERVER_NAME}`;
			expect((await putEntry(olga, account, {})).status).toBe(200);

			// One change holds the bridge's turn while the bridge starts again, and the two that follow
			// wait for it, in the order they came: the entry's removal, then a change of the entry.
			const holding = putEntry(olga, other, {});
			await sleep(300);
			const removal = deleteEntry(platformAdmin, account);
			await sleep(300);
			const change = putEntry(olga, account, { tenantIds: [HOME.id] });
			const answers = await Promise.all([holding, removal, change]);

			expect(answers.map(({ status }) => status)).toEqual([200, 200, 404]);
			expect(answers[2]?.body).toEqual({ error: 'not found' });
			const accounts = ((await readBridgeAllowlist()) as { matrixUserId: string }[]).map(
				({ matrixUserId }) => matrixUserId
			);
			expect(accounts).toContain(other);
			expect(accounts).not.toContain(account);
			// A change is recorded once it gave the bridge's turn back: the record of the removal may come
			// after the one of the change that its end let through.
			const latest = (await readTrace()).slice(0, 3);
			expect(latest.map(({ outcome }) => outcome).sort()).toEqual(['done', 'done', 'not found']);
		}, 180_000);

		it("answers 409 for a bridge that is not running, and 404 for an organization that has none, as the admin API's change does", async () => {
			const waiting = await client
				.signIn(GINA)
				.call(
					'PUT',
					`/organizations/${WAITING_ORGANIZATION}/allowlist/${encodeURIComponent('@gina:globex.example.test')}`,
					{}
				);
			const none = await client
				.signIn(IVAN)
				.call(
					'PUT',
					`/organizations/${BRIDGELESS_ORGANIZATION}/allowlist/${encodeURIComponent('@ivan:initech.example.test')}`,
					{}
				);

			expect(waiting).toMatchObject({
				status: 409,
				body: { error: 'not running', state: WAITING }
			});
			expect(none).toMatchObject({ status: 404, body: { error: 'not found' } });
		});

		it('removes an entry, applies it by starting the bridge again, and records it, with no need of the directory for the person who left', async () => {
			const starts = countStarts();
			const platformAdmin = client.signIn(PLATFORM_ADMIN);
			directory.setAvailable(false);

			const answer = await deleteEntry(platformAdmin, `@leaver:${SERVER_NAME}`);

			expect(answer.status).toBe(200);
			expect(Date.parse((answer.body as { appliedAt: string }).appliedAt)).toBeLessThanOrEqual(
				Date.now()
			);
			expect(countStarts()).toBe(starts + 1);
			expect(
				((await readBridgeAllowlist()) as { matrixUserId: string }[]).map(
					({ matrixUserId }) => matrixUserId
				)
			).not.toContain(`@leaver:${SERVER_NAME}`);
			const [record] = await readTrace();
			expect(record).toMatchObject({
				author: { kind: 'person', email: PLATFORM_ADMIN.email },
				outcome: 'done',
				targets: [
					{ kind: 'bridge', id: bridgeId, change: 'changed' },
					{ kind: 'matrix-user', id: `@leaver:${SERVER_NAME}`, change: 'removed' }
				]
			});
		}, 120_000);

		it('says an entry that is not on the allowlist is not found, and starts nothing', async () => {
			const starts = countStarts();

			// A platform admin asks: Olga met the same refusal, a moment ago, which the trace holds once.
			const answer = await deleteEntry(client.signIn(PLATFORM_ADMIN), `@leaver:${SERVER_NAME}`);

			expect(answer).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(countStarts()).toBe(starts);
			const [record] = await readTrace();
			expect(record).toMatchObject({
				outcome: 'not found',
				author: { kind: 'person', email: PLATFORM_ADMIN.email }
			});
		});

		// Last of the changes: the bridge is left without a process that runs, until the platform
		// starts it again.
		it("answers 502 with the step the bridge stopped at, and that the allowlist is saved, when the bridge does not start again with a change, and records it with the platform's reason", async () => {
			const account = `@crowd04:${SERVER_NAME}`;
			const databaseUrl = new URL(inject('postgresAdminUrl'));
			databaseUrl.pathname = `/teamsconnect_${bridgeId}`;
			// The bridge's database refuses its connections, as one that is down would.
			const allowConnections = await refuseConnections(
				inject('postgresAdminUrl'),
				databaseUrl.href
			);
			let answer;
			try {
				answer = await putEntry(olga, account, {});
			} finally {
				await allowConnections();
			}

			expect(answer).toMatchObject({
				status: 502,
				body: { error: 'failed', step: 'restart', saved: true }
			});
			// The reason is the platform's English, which an organization admin is not told.
			expect(JSON.stringify(answer.body)).not.toContain('bridge ended');
			expect(
				((await readBridgeAllowlist()) as { matrixUserId: string }[]).map(
					({ matrixUserId }) => matrixUserId
				)
			).toContain(account);
			const [record] = await readTrace();
			expect(record).toMatchObject({
				outcome: 'failed',
				step: 'restart',
				reason: 'The bridge ended before it was ready'
			});
		}, 180_000);
	});

	describe('who may read it', () => {
		it("refuses the admin of another organization, a person who administers none, and a request without a token, on each of the section's routes", async () => {
			const routes = [
				['GET', `/organizations/${ORGANIZATION}/allowlist`],
				[
					'PUT',
					`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(`@adam:${SERVER_NAME}`)}`
				],
				[
					'DELETE',
					`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(`@adam:${SERVER_NAME}`)}`
				],
				['GET', `/organizations/${ORGANIZATION}/directory?q=adam`]
			] as const;
			const sessions = [client.signIn(GINA), client.signIn(MIA)];

			for (const [method, path] of routes) {
				for (const session of sessions) {
					const answer = await session.call(method, path, method === 'PUT' ? {} : undefined);
					expect({ method, path, status: answer.status }).toEqual({ method, path, status: 403 });
				}
				const without = await client.callWithoutToken(method, path);
				expect({ method, path, status: without.status }).toEqual({ method, path, status: 401 });
			}
		});
	});
});
