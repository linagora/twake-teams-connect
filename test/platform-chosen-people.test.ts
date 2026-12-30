import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { renderNotice } from '../src/notices.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { Browser } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import {
	answerOnboardingApp,
	connectAs,
	followSetupPage,
	followToPlatform
} from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import {
	beginTenantSession,
	countReadinessRestarts,
	runTenantSession,
	waitForReadinessRestarts,
	walkTenantSession
} from './harness/platform-sessions.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	readExpectedPeople,
	readTenantAccounts,
	refuseSetupStarts,
	type TenantAccountRow
} from './harness/postgres.js';
import { makeStepLine } from './harness/setup-page.js';
import { waitForValue } from './harness/wait.js';

// The people whom the organization admin chooses with a connection URL (#511): one session of the tenant
// admin connects the tenant, gives these people access and sets their accounts up, where the allowlist
// could name the tenant only once it was connected, and a second session had to follow.

const ORGANIZATION = 'org-chosen-people';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
// A second organization, whose bridge waits for the home tenant that a session connects.
const WAITING_ORGANIZATION = 'org-chosen-people-waiting';
const WAITING_SERVER_NAME = `${WAITING_ORGANIZATION}.example.com`;
// A third, whose bridge waits until it is deleted.
const DELETED_ORGANIZATION = 'org-chosen-people-deleted';
const DELETED_SERVER_NAME = `${DELETED_ORGANIZATION}.example.com`;

function makeTenant(name: string, domain: string) {
	return { id: randomUUID(), name, domain, admin: `admin@${domain}` };
}

// The home tenant that the running bridge has from its creation, set up by hand, and its partner tenants,
// each in a case of its own.
const HOME = makeTenant('Contoso Home', 'contoso.test');
const FABRIKAM = makeTenant('Fabrikam Partners', 'fabrikam.test'); // one session, start to end
const TAILWIND = makeTenant('Tailwind Partners', 'tailwind.test'); // people who change meanwhile
const LITWARE = makeTenant('Litware Partners', 'litware.test'); // after a tenant that is refused
const WINGTIP = makeTenant('Wingtip Partners', 'wingtip.test'); // by hand
const NORTHWIND = makeTenant('Northwind Partners', 'northwind.test'); // a session that is cut
// The tenants of the bridge that waits.
const LATE_PARTNER = makeTenant('Proseware Partners', 'proseware.test');
const LATE_HOME = makeTenant('Adatum Home', 'adatum.test');
const TENANTS = [FABRIKAM, TAILWIND, LITWARE, WINGTIP, NORTHWIND, LATE_PARTNER, LATE_HOME];

interface Person {
	readonly matrixUserId: string;
	readonly email: string;
}

function makePerson(uid: string, domain: string, serverName: string = SERVER_NAME): Person {
	return { matrixUserId: `@${uid}:${serverName}`, email: `${uid}@${domain}` };
}

const ELSEWHERE = 'elsewhere.test';
const ADA = makePerson('ada', ELSEWHERE);
const GRACE = makePerson('grace', ELSEWHERE);
// Alan, Joan and Kay are on the allowlist, for the home tenant, before a URL chooses them.
const ALAN = makePerson('alan', HOME.domain);
const JOAN = makePerson('joan', HOME.domain);
const KAY = makePerson('kay', HOME.domain);
const LEE = makePerson('lee', ELSEWHERE);
const MAY = makePerson('may', ELSEWHERE);
const NED = makePerson('ned', ELSEWHERE);
const OLA = makePerson('ola', ELSEWHERE);
const PAT = makePerson('pat', ELSEWHERE);
const QUIN = makePerson('quin', ELSEWHERE);
// Eve and Fay have accounts of the home tenant that connects last, and Eve a guest account elsewhere.
const EVE = makePerson('eve', LATE_HOME.domain, WAITING_SERVER_NAME);
const FAY = makePerson('fay', LATE_HOME.domain, WAITING_SERVER_NAME);
const GUS = makePerson('gus', ELSEWHERE, DELETED_SERVER_NAME);
const PEOPLE = [ADA, GRACE, ALAN, JOAN, KAY, LEE, MAY, NED, OLA, PAT, QUIN, EVE, FAY, GUS];

// An entry of the allowlist, as the bridge's settings have it.
interface Entry extends Person {
	readonly tenants: readonly string[];
}

// What the operator's API answers to an ask, and what it lists of a URL.
interface AskedConnection {
	readonly id: string;
	readonly url: string;
	readonly people: readonly Person[];
}
interface PendingConnection {
	readonly id: string;
	readonly people: readonly Person[];
	readonly failure: { readonly reason: string } | null;
}

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

const fr = CATALOGUES.fr.connection;
const PARTNER_STEPS = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
] as const;
// What the bot's message says once an account is ready, before it names the tenant and gives its URL.
const READY = /^Votre accès au tenant suivant est prêt/;

// The bot's first message to a person whose access to the tenant is being prepared, which gives no URL.
function makeFirstMessage(tenant: { readonly name: string }): string {
	return renderNotice({ kind: 'firstSignInUrls', urls: [], preparing: [tenant.name] }, 'fr');
}

// The line of an address in a list of the URL's page.
function makeAddressLine({ email }: Person): string {
	return `<li><code>${email}</code></li>`;
}

function pickMatrixUsers({ targets }: TracedRecord): unknown[] {
	return targets.filter(({ kind }) => kind === 'matrix-user');
}

describe('the people chosen with a connection URL', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let waitingId = '';

	const createBridge = async (organizationId: string, tenants?: object): Promise<string> => {
		const serverName = `${organizationId}.example.com`;
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${serverName}`,
			...(tenants === undefined ? {} : { tenants })
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		const { id } = created.body as { id: string };
		await signAgreement(platform, id);
		return id;
	};
	const ask = (id: string, body: object) =>
		platform.callApi('POST', `/bridges/${id}/connections`, body);
	const askWith = async (
		id: string,
		role: 'home' | 'partner',
		people: readonly { readonly matrixUserId: string; readonly email?: string }[]
	): Promise<AskedConnection> => {
		const asked = await ask(id, { role, people });
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		const connection = asked.body as AskedConnection;
		platform.logGuard.addCanary(new URL(connection.url).pathname.split('/').at(-1) ?? '');
		return connection;
	};
	const readPending = async (id: string, connectionId: string): Promise<PendingConnection | null> =>
		(
			(await platform.callApi('GET', `/bridges/${id}/connections`)).body as {
				connections: PendingConnection[];
			}
		).connections.find((connection) => connection.id === connectionId) ?? null;
	const readBridge = async (id: string) =>
		(await platform.callApi('GET', `/bridges/${id}`)).body as {
			// No home tenant while the bridge waits for it.
			tenants: {
				home?: { name: string; setup: string };
				partners: { name: string; setup: string }[];
			};
			allowlist: Entry[];
		};
	const readAllowlist = async (id: string): Promise<Entry[]> => (await readBridge(id)).allowlist;
	const setAllowlist = async (entries: readonly Entry[]): Promise<void> => {
		const changed = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, entries);
		if (changed.status !== 200) throw new Error(`The change answered ${String(changed.status)}`);
	};
	// How the tenants of the bridge are set up, by the names of the tenants.
	const readSetupWords = async (id: string): Promise<Record<string, string>> => {
		const { home, partners } = (await readBridge(id)).tenants;
		return Object.fromEntries(
			[...(home === undefined ? [] : [home]), ...partners].map(({ name, setup }) => [name, setup])
		);
	};
	const readAccounts = async (
		id: string,
		tenant: { readonly id: string }
	): Promise<readonly TenantAccountRow[]> =>
		(await readTenantAccounts(platform.databaseUrl, id))[tenant.id] ?? [];
	const readInvited = async (tenant: { readonly id: string }): Promise<string[]> =>
		(await microsoft.control.listInvitations(tenant.id)).map(({ address }) => address).sort();
	// The latest record of the action that names the target.
	const readRecord = async (
		organizationId: string,
		action: string,
		targetId: string
	): Promise<TracedRecord> => {
		const page = await platform.callApi('GET', `/trace?organization=${organizationId}&limit=200`);
		const found = (page.body as { records: TracedRecord[] }).records.find(
			(record) => record.action === action && record.targets.some(({ id }) => id === targetId)
		);
		if (found === undefined) throw new Error(`No record of ${action} names the target`);
		return found;
	};
	// What the bot wrote to the person, in the order it wrote it.
	const readMessagesTo = (person: Person): string[] =>
		homeserver.messages.filter(({ to }) => to === person.matrixUserId).map(({ body }) => body);
	const waitForMessage = (person: Person, position: number): Promise<string> =>
		waitForValue(
			async () => readMessagesTo(person)[position] ?? null,
			`the bridge bot's message ${String(position + 1)} to a person`,
			{ timeoutMs: 40_000 }
		);

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map(
				[ORGANIZATION, WAITING_ORGANIZATION, DELETED_ORGANIZATION].map((organizationId) => [
					organizationId,
					{ chartVersion: CHART_VERSION, domain: `${organizationId}.example.com` }
				])
			)
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const { id, name, domain, admin } of TENANTS) {
			await microsoft.control.addTenant(id, name, [domain]);
			await microsoft.control.addUser(id, admin, 'Member', [], null, true);
		}
		for (const { matrixUserId } of PEOPLE) homeserver.knowAccount(matrixUserId);
		bridgeId = await createBridge(ORGANIZATION, {
			home: { id: HOME.id, name: HOME.name, emailDomains: [HOME.domain] },
			partners: []
		});
		waitingId = await createBridge(WAITING_ORGANIZATION);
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

	it('get their accounts in the one session that connects a partner tenant, invited or found, all assigned, and their sign-in URL once they are', async () => {
		await setAllowlist([{ ...ALAN, tenants: [HOME.name] }]);
		expect(await waitForMessage(ALAN, 0)).toContain('/signin/');
		const guestOfGrace = await microsoft.control.addUser(FABRIKAM.id, GRACE.email, 'Guest');

		// Alan keeps the address of his entry, which the ask leaves out.
		const asked = await askWith(bridgeId, 'partner', [
			ADA,
			GRACE,
			{ matrixUserId: ALAN.matrixUserId }
		]);
		expect(asked.people).toEqual([ADA, GRACE, ALAN]);
		expect(await readPending(bridgeId, asked.id)).toMatchObject({ people: [ADA, GRACE, ALAN] });
		// Nobody gains anything before the tenant connects.
		expect(await readAllowlist(bridgeId)).toEqual([{ ...ALAN, tenants: [HOME.name] }]);

		// The session stands at the assignments, while the bridge starts again with its new tenant.
		await microsoft.control.holdSetupCall('assign');
		const { before, owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			FABRIKAM.admin,
			{ url: asked.url }
		);
		expect(before.html).toContain(makePageText('fr', fr.setup.peopleIntro.partner));
		for (const person of [ADA, GRACE, ALAN]) {
			expect(before.html).toContain(makeAddressLine(person));
		}
		for (const person of [ADA, GRACE]) {
			expect(await waitForMessage(person, 0)).toBe(makeFirstMessage(FABRIKAM));
		}
		expect(await waitForMessage(ALAN, 1)).toBe(
			renderNotice({ kind: 'tenantsBeingPrepared', tenants: [FABRIKAM.name] }, 'fr')
		);
		expect(await readSetupWords(bridgeId)).toEqual({
			[HOME.name]: 'byHand',
			[FABRIKAM.name]: 'incomplete'
		});

		const restarts = countReadinessRestarts(platform);
		await microsoft.control.releaseSetupCalls();
		const page = await followSetupPage(answered, owner);

		expect(page.html).toContain(makePageText('fr', fr.setup.done));
		for (const step of PARTNER_STEPS) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		await waitForReadinessRestarts(platform, restarts + 1);
		for (const [person, position] of [
			[ADA, 1],
			[GRACE, 1],
			[ALAN, 2]
		] as const) {
			const ready = await waitForMessage(person, position);
			expect(ready).toMatch(READY);
			expect(ready).toContain(FABRIKAM.name);
			expect(ready).toContain('/signin/');
		}

		// Microsoft holds an invitation for the two people whom no account carried, and every account of the
		// three assigned, and nobody else's.
		expect(await readInvited(FABRIKAM)).toEqual([ADA.email, ALAN.email]);
		const accounts = await readAccounts(bridgeId, FABRIKAM);
		expect(accounts).toEqual([
			expect.objectContaining({ ...toAccount(ADA), createdBySetup: true, isAssigned: true }),
			expect.objectContaining({ ...toAccount(ALAN), createdBySetup: true, isAssigned: true }),
			expect.objectContaining({
				...toAccount(GRACE),
				accountId: guestOfGrace,
				createdBySetup: false,
				isAssigned: true
			})
		]);
		const app = (await microsoft.control.listApplications(FABRIKAM.id)).find(
			({ appId }) => appId === microsoft.clientId
		);
		expect(app?.assignmentRequired).toBe(true);
		expect([...(app?.assignedAccountIds ?? [])].sort()).toEqual(
			accounts.map(({ accountId }) => accountId).sort()
		);
		expect(await readSetupWords(bridgeId)).toEqual({
			[HOME.name]: 'byHand',
			[FABRIKAM.name]: 'done'
		});

		// The allowlist has them from now on, and the URL nobody.
		expect(await readAllowlist(bridgeId)).toEqual([
			{ ...ALAN, tenants: [HOME.name, FABRIKAM.name] },
			{ ...ADA, tenants: [FABRIKAM.name] },
			{ ...GRACE, tenants: [FABRIKAM.name] }
		]);
		expect(await readExpectedPeople(platform.databaseUrl, bridgeId)).toEqual({ [asked.id]: [] });
		// The trace names the people whom the ask chose, whom nothing had given access yet, and those who
		// gained it as the tenant connected.
		expect(pickMatrixUsers(await readRecord(ORGANIZATION, 'connection.ask', asked.id))).toEqual(
			[ADA, GRACE, ALAN].map(({ matrixUserId: id }) => ({ kind: 'matrix-user', id, change: null }))
		);
		const use = await readRecord(ORGANIZATION, 'connection.use', asked.id);
		expect(use.outcome).toBe('done');
		expect(use.targets).toContainEqual({ kind: 'tenant', id: FABRIKAM.id, change: 'added' });
		expect(pickMatrixUsers(use)).toHaveLength(3);
		expect(pickMatrixUsers(use)).toEqual(
			expect.arrayContaining([
				{ kind: 'matrix-user', id: ADA.matrixUserId, change: 'added' },
				{ kind: 'matrix-user', id: GRACE.matrixUserId, change: 'added' },
				{ kind: 'matrix-user', id: ALAN.matrixUserId, change: 'changed' }
			])
		);
	}, 120_000);

	it('get their accounts in one session of each tenant of a bridge that waits, whose bot writes to them once the home tenant starts it', async () => {
		const partner = await askWith(waitingId, 'partner', [EVE]);
		const partnerPage = await walkTenantSession(
			platform,
			microsoft,
			waitingId,
			LATE_PARTNER.admin,
			{ url: partner.url }
		);

		expect(partnerPage.page.html).toContain(makePageText('fr', fr.setup.done));
		expect(await readSetupWords(waitingId)).toEqual({ [LATE_PARTNER.name]: 'done' });
		expect(await readAllowlist(waitingId)).toEqual([{ ...EVE, tenants: [LATE_PARTNER.name] }]);
		expect(await readInvited(LATE_PARTNER)).toEqual([EVE.email]);
		expect(platform.findBridgeStarts(waitingId)).toEqual([]);

		const accountIds = [
			await microsoft.control.addUser(LATE_HOME.id, EVE.email, 'Member'),
			await microsoft.control.addUser(LATE_HOME.id, FAY.email, 'Member')
		];
		const home = await askWith(waitingId, 'home', [EVE, FAY]);
		await microsoft.control.holdSetupCall('assign');
		const { before, owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			waitingId,
			LATE_HOME.admin,
			{ url: home.url }
		);
		expect(before.html).toContain(makePageText('fr', fr.setup.peopleIntro.home));
		for (const person of [EVE, FAY]) expect(before.html).toContain(makeAddressLine(person));

		// The bridge starts for the first time while the session stands at the assignments: the bot gives Eve
		// the URL of the partner tenant alone, where Eve's account is ready, and Fay none.
		const first = await waitForMessage(EVE, 0);
		expect(first.match(/\/signin\//g)).toHaveLength(1);
		expect(first).toContain(LATE_PARTNER.name);
		expect(await waitForMessage(FAY, 0)).toBe(makeFirstMessage(LATE_HOME));

		await microsoft.control.releaseSetupCalls();
		const page = await followSetupPage(answered, owner);

		expect(page.html).toContain(makePageText('fr', fr.setup.done));
		for (const person of [EVE, FAY]) {
			const ready = await waitForMessage(person, 1);
			expect(ready).toMatch(READY);
			expect(ready).toContain(LATE_HOME.name);
			expect(ready).toContain('/signin/');
		}
		expect(await readSetupWords(waitingId)).toEqual({
			[LATE_HOME.name]: 'done',
			[LATE_PARTNER.name]: 'done'
		});
		expect(await readAllowlist(waitingId)).toEqual([
			{ ...EVE, tenants: [LATE_PARTNER.name, LATE_HOME.name] },
			{ ...FAY, tenants: [LATE_HOME.name] }
		]);
		expect(await readAccounts(waitingId, LATE_HOME)).toEqual(
			[EVE, FAY].map((person, index) =>
				expect.objectContaining({
					...toAccount(person),
					accountId: accountIds[index],
					createdBySetup: false,
					isAssigned: true
				})
			)
		);
	}, 180_000);

	it('gain nothing once the allowlist lets them go, and follow the address that their entry has when the tenant admin comes', async () => {
		const current = await readAllowlist(bridgeId);
		await setAllowlist([
			...current,
			{ ...JOAN, tenants: [HOME.name] },
			{ ...KAY, tenants: [HOME.name] }
		]);
		const asked = await askWith(bridgeId, 'partner', [JOAN, KAY, LEE]);

		const moved = { ...KAY, email: `kay.moved@${HOME.domain}` };
		platform.logGuard.addCanary(moved.email);
		await setAllowlist([...current, { ...moved, tenants: [HOME.name] }]);
		expect(await readPending(bridgeId, asked.id)).toMatchObject({ people: [moved, LEE] });
		const { before, page } = await walkTenantSession(
			platform,
			microsoft,
			bridgeId,
			TAILWIND.admin,
			{ url: asked.url }
		);

		for (const person of [moved, LEE]) expect(before.html).toContain(makeAddressLine(person));
		for (const person of [JOAN, KAY]) expect(before.html).not.toContain(person.email);
		expect(page.html).toContain(makePageText('fr', fr.setup.done));
		expect(await readAllowlist(bridgeId)).toEqual([
			...current,
			{ ...moved, tenants: [HOME.name, TAILWIND.name] },
			{ ...LEE, tenants: [TAILWIND.name] }
		]);
		expect(await readInvited(TAILWIND)).toEqual([moved.email, LEE.email]);
		expect((await readAccounts(bridgeId, TAILWIND)).map(({ address }) => address)).toEqual([
			moved.email,
			LEE.email
		]);
	}, 120_000);

	it('gain nothing from a tenant that the bridge holds already, which is refused, and wait with the URL for the tenant that it is for', async () => {
		const current = await readAllowlist(bridgeId);
		const asked = await askWith(bridgeId, 'partner', [MAY]);
		const other = new Browser();
		const started = await other.visit(`${asked.url}/setup`);
		if (started.location === null) throw new Error(`No redirect, but ${String(started.status)}`);
		const refused = await followToPlatform(
			await answerOnboardingApp(started.location, FABRIKAM.admin, 'accept', other),
			{},
			other
		);

		expect(refused.status).toBe(409);
		expect(refused.html).toContain(makePageText('fr', fr.failures['already connected'].title));
		expect(await readAllowlist(bridgeId)).toEqual(current);
		expect(await readPending(bridgeId, asked.id)).toMatchObject({
			people: [MAY],
			failure: { reason: 'already connected' }
		});

		await runTenantSession(platform, microsoft, bridgeId, LITWARE.admin, { url: asked.url });

		expect(await readAllowlist(bridgeId)).toEqual([
			...current,
			{ ...MAY, tenants: [LITWARE.name] }
		]);
		expect(await readAccounts(bridgeId, LITWARE)).toEqual([
			expect.objectContaining({ ...toAccount(MAY), createdBySetup: true, isAssigned: true })
		]);
	}, 120_000);

	it('are erased with the URL that is revoked, and gain nothing from it', async () => {
		const current = await readAllowlist(bridgeId);
		const asked = await askWith(bridgeId, 'partner', [NED]);
		const kept = (await readExpectedPeople(platform.databaseUrl, bridgeId))[asked.id];

		const revoked = await platform.callApi(
			'DELETE',
			`/bridges/${bridgeId}/connections/${asked.id}`
		);

		expect(kept).toEqual([NED]);
		expect(revoked.status).toBe(200);
		expect((await readExpectedPeople(platform.databaseUrl, bridgeId))[asked.id]).toEqual([]);
		const page = await new Browser().visit(asked.url);
		expect(page.html).toContain(makePageText('fr', fr.failures.revoked.title));
		expect(page.html).not.toContain(NED.email);
		expect(await readAllowlist(bridgeId)).toEqual(current);
	});

	it('get access as well where the tenant is connected by hand through the same URL, with their sign-in URL at once', async () => {
		const current = await readAllowlist(bridgeId);
		const asked = await askWith(bridgeId, 'partner', [OLA]);

		const page = await connectAs(asked.url, WINGTIP.admin, {}, new Browser());

		expect(page.status).toBe(200);
		expect(page.html).toContain(makePageText('fr', fr.peopleByHand));
		expect(page.html).toContain(makeAddressLine(OLA));
		expect(await readAllowlist(bridgeId)).toEqual([
			...current,
			{ ...OLA, tenants: [WINGTIP.name] }
		]);
		expect((await readSetupWords(bridgeId))[WINGTIP.name]).toBe('byHand');
		const first = await waitForMessage(OLA, 0);
		expect(first).toContain(WINGTIP.name);
		expect(first).toContain('/signin/');
		expect((await readExpectedPeople(platform.databaseUrl, bridgeId))[asked.id]).toEqual([]);
	}, 120_000);

	it('wait for their account where the platform stops between the connection of the tenant and its setup, which an update URL then finishes', async () => {
		const asked = await askWith(bridgeId, 'partner', [PAT]);
		const lift = await refuseSetupStarts(platform.databaseUrl);
		await expect(
			runTenantSession(platform, microsoft, bridgeId, NORTHWIND.admin, { url: asked.url }).finally(
				lift
			)
		).rejects.toThrow('The session did not start: 500');

		// The tenant is connected, and is not one that reads as set up by hand: the bot gives Pat no URL,
		// before the platform starts again as after.
		expect(await waitForMessage(PAT, 0)).toBe(makeFirstMessage(NORTHWIND));
		await platform.restart();
		expect((await readSetupWords(bridgeId))[NORTHWIND.name]).toBe('incomplete');
		expect(await readAccounts(bridgeId, NORTHWIND)).toEqual([]);

		await runTenantSession(platform, microsoft, bridgeId, NORTHWIND.admin, {
			tenantId: NORTHWIND.id
		});

		expect((await readSetupWords(bridgeId))[NORTHWIND.name]).toBe('done');
		expect(await readAccounts(bridgeId, NORTHWIND)).toEqual([
			expect.objectContaining({ ...toAccount(PAT), createdBySetup: true, isAssigned: true })
		]);
		const ready = await waitForMessage(PAT, 1);
		expect(ready).toMatch(READY);
		expect(ready).toContain(NORTHWIND.name);
		expect(ready).toContain('/signin/');
		expect(readMessagesTo(PAT)).toHaveLength(2);
	}, 180_000);

	it('come from a file on the command line, which tells them with the URL and with the pending URLs', async () => {
		const file = await platform.writeJsonFile('people', [
			QUIN,
			{ matrixUserId: ALAN.matrixUserId }
		]);
		const connectionUrl = ['bridges', 'connection-url', bridgeId];

		const asked = JSON.parse(
			await platform.runCli([...connectionUrl, '--role', 'partner', '--people', file])
		) as AskedConnection;
		platform.logGuard.addCanary(new URL(asked.url).pathname.split('/').at(-1) ?? '');
		const listed = JSON.parse(await platform.runCli(['bridges', 'connection-urls', bridgeId])) as {
			connections: PendingConnection[];
		};
		const withTenant = await platform.runCliToItsEnd([
			...connectionUrl,
			'--tenant',
			FABRIKAM.id,
			'--people',
			file
		]);

		expect(asked.people).toEqual([QUIN, ALAN]);
		expect(listed.connections.find(({ id }) => id === asked.id)).toMatchObject({
			people: [QUIN, ALAN]
		});
		// An update URL chooses nobody: its session applies the allowlist.
		expect(withTenant.exitCode).not.toBe(0);
		expect(withTenant.stderr.join('\n')).toMatch(/--people <file/);
	});

	it('are refused by the operator’s API, each by their place in the ask, where the bridge would not take them, and no URL is given', async () => {
		const before = Object.keys(await readExpectedPeople(platform.databaseUrl, bridgeId));

		const invalid = await ask(bridgeId, {
			role: 'partner',
			people: [
				{ matrixUserId: 'quin', email: QUIN.email },
				{ matrixUserId: '@quin:elsewhere.example.com', email: QUIN.email },
				{ matrixUserId: NED.matrixUserId, email: 'not an address' },
				{ matrixUserId: NED.matrixUserId },
				{ ...ALAN, email: `alan.other@${HOME.domain}` },
				{ matrixUserId: QUIN.matrixUserId, email: ADA.email.toUpperCase() },
				QUIN,
				QUIN,
				{ matrixUserId: `@someone:${SERVER_NAME}`, email: QUIN.email }
			]
		});
		const mistyped = await ask(bridgeId, { role: 'partner', people: [{ ...QUIN, mail: 'x' }] });
		const forAnUpdate = await ask(bridgeId, { tenantId: FABRIKAM.id, people: [QUIN] });

		expect(invalid).toEqual({
			status: 400,
			body: {
				error: 'invalid',
				issues: [
					{ path: 'people.0.matrixUserId', message: 'Not a Matrix user id' },
					{
						path: 'people.1.matrixUserId',
						message: "Not an account of the organization's server"
					},
					{ path: 'people.2.email', message: 'Not an email address' },
					{ path: 'people.3.email', message: 'Not an email address' },
					{ path: 'people.4.email', message: 'Not the address of their entry' },
					{ path: 'people.5.email', message: 'Two entries with the same email address' },
					{ path: 'people.6.matrixUserId', message: 'Two entries for the same Matrix account' },
					{ path: 'people.7.matrixUserId', message: 'Two entries for the same Matrix account' },
					{ path: 'people.8.email', message: 'Two entries with the same email address' }
				]
			}
		});
		expect([mistyped.status, forAnUpdate.status]).toEqual([400, 400]);
		expect(Object.keys(await readExpectedPeople(platform.databaseUrl, bridgeId))).toEqual(before);
	});

	it('are erased with the bridge', async () => {
		const deletedId = await createBridge(DELETED_ORGANIZATION);
		const asked = await askWith(deletedId, 'home', [GUS]);
		const kept = await readExpectedPeople(platform.databaseUrl, deletedId);

		const deleted = await platform.callApi('DELETE', `/bridges/${deletedId}`);

		expect(kept).toEqual({ [asked.id]: [GUS] });
		expect(deleted.status).toBe(200);
		expect(await readExpectedPeople(platform.databaseUrl, deletedId)).toEqual({ [asked.id]: [] });
	});
});

// What a session keeps of a person's account, by the person: their Matrix account and their address.
function toAccount({
	matrixUserId,
	email
}: Person): Pick<TenantAccountRow, 'matrixUserId' | 'address'> {
	return { matrixUserId, address: email };
}
