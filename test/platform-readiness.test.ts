import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { connectDatabase, type DatabaseHandle } from '../src/infra/db.js';
import { renderNotice } from '../src/notices.js';
import {
	markTenantAccountAssigned,
	saveTenantAccount
} from '../src/platform/connections/accounts.js';
import { makeAllowlistSetting } from '../src/platform/bridges/settings.js';
import {
	fetchPreparingTenants,
	hasSomeoneBecomeReady
} from '../src/platform/connections/readiness.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { Browser } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { createDatabase, migrateFully, PLATFORM_MIGRATIONS } from './harness/postgres.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Who is ready where (#386): the platform tells each bridge, at each start, which tenants are being
// prepared for each person, and starts a bridge again once a session made an account ready.

const HOME = { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] };
const SET_UP = { id: randomUUID(), name: 'Fabrikam Partners', emailDomains: ['fabrikam.test'] };
const INCOMPLETE = { id: randomUUID(), name: 'Tailwind Partners', emailDomains: ['tailwind.test'] };
const BY_HAND = { id: randomUUID(), name: 'Wingtip Partners', emailDomains: ['wingtip.test'] };
const TENANTS = { home: HOME, partners: [SET_UP, INCOMPLETE, BY_HAND] };
const SERVER = 'srv.example.com';

function makeEntry(localpart: string, address: string, tenants: readonly string[]) {
	return { matrixUserId: `@${localpart}:${SERVER}`, email: address, tenants: [...tenants] };
}

describe('the tenants being prepared for the people of a bridge', () => {
	let database: DatabaseHandle;
	let bridges = 0;

	beforeAll(async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateFully(url, PLATFORM_MIGRATIONS);
		database = connectDatabase(url);
	}, 120_000);

	afterAll(async () => {
		await database?.close();
	});

	// A bridge with these people, and the setups that sessions left in its tenants: a session that
	// finished, one that stopped at a step, and none for the tenant set up by hand.
	const makeBridge = async (allowlist: readonly object[]): Promise<string> => {
		bridges += 1;
		const id = `bridge-${String(bridges)}`;
		await database.sql`insert into platform.bridges (id, organization_id, server_name, homeserver_url, twake_chat_url, tenants, allowlist, secrets, secrets_key_id, state) values (${id}, ${`organization-${String(bridges)}`}, ${SERVER}, 'http://homeserver.example.com', 'https://chat.example.com', ${JSON.stringify(TENANTS)}::jsonb, ${JSON.stringify(allowlist)}::jsonb, '', '', 'running')`;
		for (const [tenant, state] of [
			[SET_UP, 'done'],
			[INCOMPLETE, 'incomplete']
		] as const) {
			await database.sql`insert into platform.tenant_setups (bridge_id, tenant_id, state, started_at) values (${id}, ${tenant.id}, ${state}, now())`;
		}
		return id;
	};
	const assign = async (
		bridgeId: string,
		tenantId: string,
		person: { readonly matrixUserId: string; readonly email: string }
	): Promise<void> => {
		const target = { bridgeId, tenantId };
		const accountId = `account-${person.matrixUserId}-${person.email}`;
		await saveTenantAccount(database, target, {
			accountId,
			matrixUserId: person.matrixUserId,
			address: person.email,
			isCreated: false
		});
		await markTenantAccountAssigned(database, target, accountId);
	};
	const read = async (
		id: string,
		canRunSessions = true
	): Promise<Record<string, readonly string[]>> =>
		Object.fromEntries(
			await fetchPreparingTenants(
				database,
				{
					id,
					tenants: TENANTS,
					allowlist: (
						await database.sql<
							{ allowlist: unknown }[]
						>`select allowlist from platform.bridges where id = ${id}`
					)[0]?.allowlist
				},
				canRunSessions
			)
		);

	it('names, for each person, the tenants that a session set up where no account of theirs is assigned at their address, and none where the tenant was set up by hand', async () => {
		const ada = makeEntry('ada', 'ada@elsewhere.test', [SET_UP.name, BY_HAND.name]);
		const grace = makeEntry('grace', 'grace@elsewhere.test', [SET_UP.name]);
		const iris = makeEntry('iris', 'iris@elsewhere.test', [INCOMPLETE.name]);
		const hedy = makeEntry('hedy', 'hedy@elsewhere.test', [BY_HAND.name]);
		const bridgeId = await makeBridge([ada, grace, iris, hedy]);
		await assign(bridgeId, SET_UP.id, ada);

		expect(await read(bridgeId)).toEqual({
			[grace.matrixUserId]: [SET_UP.name],
			[iris.matrixUserId]: [INCOMPLETE.name]
		});
	});

	it('makes a person ready where an account is assigned at the address of their entry, and not where it was assigned at an address they had before', async () => {
		const ada = makeEntry('ada', 'ada@elsewhere.test', [SET_UP.name]);
		const bridgeId = await makeBridge([ada]);
		await assign(bridgeId, SET_UP.id, { ...ada, email: 'ada.before@elsewhere.test' });

		expect(await read(bridgeId)).toEqual({ [ada.matrixUserId]: [SET_UP.name] });

		await assign(bridgeId, SET_UP.id, ada);

		expect(await read(bridgeId)).toEqual({});
	});

	it('prepares nobody where the platform names no onboarding app, which runs no session, whatever the setups recorded', async () => {
		const grace = makeEntry('grace', 'grace@elsewhere.test', [SET_UP.name]);
		const bridgeId = await makeBridge([grace]);

		expect(await read(bridgeId)).toEqual({ [grace.matrixUserId]: [SET_UP.name] });
		expect(await read(bridgeId, false)).toEqual({});
	});

	it('tells that a session made someone ready when a person who was waiting is not any more, and not when only people were added', () => {
		const waiting = new Map([
			['@ada:srv', ['Fabrikam']],
			['@bob:srv', ['Fabrikam', 'Tailwind']]
		]);

		expect(hasSomeoneBecomeReady(waiting, new Map([['@bob:srv', ['Fabrikam', 'Tailwind']]]))).toBe(
			true
		);
		expect(hasSomeoneBecomeReady(waiting, new Map([...waiting, ['@bob:srv', ['Fabrikam']]]))).toBe(
			true
		);
		expect(hasSomeoneBecomeReady(waiting, waiting)).toBe(false);
		expect(hasSomeoneBecomeReady(waiting, new Map([...waiting, ['@eve:srv', ['Fabrikam']]]))).toBe(
			false
		);
		expect(hasSomeoneBecomeReady(new Map(), waiting)).toBe(false);
	});

	it('gives the bridge the stored allowlist with `preparing` on the entries of the people who wait, and the stored allowlist as it is when none does', () => {
		const ada = makeEntry('ada', 'ada@elsewhere.test', [SET_UP.name]);
		const grace = makeEntry('grace', 'grace@elsewhere.test', [SET_UP.name, BY_HAND.name]);

		expect(
			makeAllowlistSetting([ada, grace], new Map([[grace.matrixUserId, [SET_UP.name]]]))
		).toEqual([ada, { ...grace, preparing: [SET_UP.name] }]);
		expect(makeAllowlistSetting([ada, grace], new Map())).toEqual([ada, grace]);
	});
});

const ORGANIZATION = 'org-readiness';
const SERVER_NAME = `${ORGANIZATION}.example.com`;

// The tenant that sessions set up, a partner's, whose admin signs in as the account below.
const ONYX = {
	id: randomUUID(),
	name: 'Onyx Partners',
	domain: 'onyx-partners.test',
	admin: 'admin@onyx-partners.test'
};

interface Person {
	readonly matrixUserId: string;
	readonly email: string;
}

function makePerson(uid: string, address: string): Person {
	return { matrixUserId: `@${uid}:${SERVER_NAME}`, email: address };
}

// Ada gets a guest account at an address of another domain, and Bob's address is one of Onyx's own
// domains, which no guest account is made for: a session leaves him.
const ADA = makePerson('ada', 'ada@elsewhere.test');
const CAL = makePerson('cal', 'cal@elsewhere.test');
const BOB = makePerson('bob', `bob@${ONYX.domain}`);

describe('the bridge as a tenant setup session ends', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';

	// The starts that the platform made of the bridge because a session made an account ready.
	const countReadinessRestarts = (): number =>
		platform
			.findLogLines('bridge restarted with its new settings')
			.filter((line) => line['change'] === 'readiness').length;
	// The sessions whose end decided about the bridge: one restart, or none needed. The decision comes
	// after the page that says the setup ended, which the helper that runs a session waits for.
	const countDecisions = (): number =>
		countReadinessRestarts() +
		platform.findLogLines('bridge kept as it is after the session: no account made ready').length;
	const waitForReadinessRestarts = (count: number): Promise<void> =>
		waitUntil(
			async () => countReadinessRestarts() === count,
			`the platform to have started the bridge again ${String(count)} times for readiness`
		);
	const waitForDecision = (count: number): Promise<void> =>
		waitUntil(async () => countDecisions() >= count, 'the platform to decide about the bridge');
	// A session of a tenant admin: the connection that sets the tenant up, or an update of it.
	const runSession = async (ask: { readonly role: 'partner' } | { readonly tenantId: string }) => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, ask);
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		if (started.location === null) throw new Error(`No redirect, but ${String(started.status)}`);
		const callback = await answerOnboardingApp(started.location, ONYX.admin, 'accept', owner);
		const answered = await followToPlatform(callback, {}, owner);
		for (const token of await microsoft.control.listIssuedTokens()) {
			platform.logGuard.addCanary(token);
		}
		if (answered.status !== 303) {
			const said = answered.html
				.replaceAll(/<[^>]+>/g, ' ')
				.replaceAll(/\s+/g, ' ')
				.trim();
			throw new Error(
				`The session did not start: ${String(answered.status)} ${said.slice(0, 300)}`
			);
		}
		await followSetupPage(answered, owner);
	};
	// What the bot wrote to the person, in the order it wrote it.
	const readMessagesTo = (person: Person): string[] =>
		homeserver.messages.filter(({ to }) => to === person.matrixUserId).map(({ body }) => body);
	const waitForMessage = (person: Person, position: number): Promise<string> =>
		waitForValue(
			async () => readMessagesTo(person)[position] ?? null,
			`the bridge bot's message ${String(position + 1)} to a person`
		);

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }]])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		for (const person of [ADA, BOB, CAL]) platform.logGuard.addCanary(person.email);
		platform.logGuard.addCanary(ONYX.admin);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		await microsoft.control.addTenant(ONYX.id, ONYX.name, [ONYX.domain]);
		await microsoft.control.addUser(ONYX.id, ONYX.admin, 'Member', [], null, true);
		homeserver.knowAccount(ADA.matrixUserId);
		homeserver.knowAccount(BOB.matrixUserId);
		homeserver.knowAccount(CAL.matrixUserId);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`,
			tenants: {
				home: { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] },
				partners: []
			}
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		bridgeId = (created.body as { id: string }).id;
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('starts the bridge again for the connection of the tenant alone, and for no session that ends with nobody to tell', async () => {
		const starts = platform.findBridgeStarts(bridgeId).length;
		const decisions = countDecisions();

		await runSession({ role: 'partner' });

		await waitForDecision(decisions + 1);
		expect(countReadinessRestarts()).toBe(0);
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts + 1);
		expect(homeserver.messages).toEqual([]);
	});

	it('tells the people added to the tenant that their access is being prepared, since a session set it up', async () => {
		const added = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, [
			{ ...ADA, tenants: [ONYX.name] },
			{ ...BOB, tenants: [ONYX.name] },
			{ ...CAL, tenants: [ONYX.name] }
		]);
		expect(added.status).toBe(200);

		const told = renderNotice({ kind: 'firstSignInUrls', urls: [], preparing: [ONYX.name] }, 'fr');
		for (const person of [ADA, BOB, CAL]) expect(await waitForMessage(person, 0)).toBe(told);
	});

	it('starts the bridge again once when a session makes accounts ready, however many, and its bot gives the URL to those people alone', async () => {
		const before = countReadinessRestarts();

		await runSession({ tenantId: ONYX.id });

		await waitForReadinessRestarts(before + 1);
		for (const person of [ADA, CAL]) {
			const ready = await waitForMessage(person, 1);
			expect(ready).toMatch(/^Votre accès au tenant suivant est prêt/);
			expect(ready).toContain(ONYX.name);
			expect(ready).toContain('/signin/');
			expect(readMessagesTo(person)).toHaveLength(2);
		}
		// Bob's address is one of the tenant's own domains: no guest account is made for it, and he waits on.
		expect(readMessagesTo(BOB)).toHaveLength(1);
		// Both accounts were made ready by the session: one restart served them, and no second came.
		expect(countReadinessRestarts()).toBe(before + 1);
	});

	it('starts nothing again for a session that made nobody ready, and its bot writes nothing', async () => {
		const restarts = countReadinessRestarts();
		const starts = platform.findBridgeStarts(bridgeId).length;
		const written = homeserver.messages.length;
		const decisions = countDecisions();

		await runSession({ tenantId: ONYX.id });

		await waitForDecision(decisions + 1);
		expect(countReadinessRestarts()).toBe(restarts);
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts);
		expect(homeserver.messages).toHaveLength(written);
	});
});
