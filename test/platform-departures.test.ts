import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import {
	countReadinessRestarts,
	countSessionDecisions,
	waitForReadinessRestarts,
	waitForSessionDecisions
} from './harness/platform-sessions.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { makePersonLine, makeStepLine } from './harness/setup-page.js';
import { waitForValue } from './harness/wait.js';
import { readTenantAccounts, saveAssignedAccount, saveTenantSetup } from './harness/postgres.js';

// The departures of a tenant that a session set up: a person removed from the allowlist loses their
// assignment at the tenant's next update session, which finds what the allowlist asks for once the people
// waiting are assigned, and never from the list it read before. The guest account stays in the tenant.

const ORGANIZATION = 'org-departures';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
const OTHER_ORGANIZATION = 'org-departures-b';
const OTHER_SERVER_NAME = `${OTHER_ORGANIZATION}.example.com`;
const HOME_ORGANIZATION = 'org-departures-home';
const HOME_SERVER_NAME = `${HOME_ORGANIZATION}.example.com`;

const ONYX = {
	id: randomUUID(),
	name: 'Onyx Partners',
	domain: 'onyx-partners.test',
	admin: 'admin@onyx-partners.test'
};

// A second partner tenant of the first organization's bridge, where a person has an account too.
const JADE = {
	id: randomUUID(),
	name: 'Jade Partners',
	domain: 'jade-partners.test',
	admin: 'admin@jade-partners.test'
};

interface Person {
	readonly uid: string;
	readonly address: string;
}

function makePerson(uid: string, address = `${uid}@elsewhere.test`): Person {
	return { uid, address };
}

const ADA = makePerson('ada');
const CAL = makePerson('cal');
const DEE = makePerson('dee');

const fr = CATALOGUES.fr.connection;

// An organization's home tenant, which a session set up, and whose people have accounts of its own domain.
const CONTOSO = {
	id: randomUUID(),
	name: 'Contoso Home',
	domain: 'contoso-home.test',
	admin: 'admin@contoso-home.test'
};

function entry(person: Person, serverName = SERVER_NAME, tenantName = ONYX.name) {
	return {
		matrixUserId: `@${person.uid}:${serverName}`,
		email: person.address,
		tenants: [tenantName]
	};
}

interface ViewedTenant {
	readonly id: string;
	readonly setup: string;
	readonly changes?: readonly { readonly kind: string; readonly matrixUserId: string }[];
}

describe('the departures of a tenant that a session set up', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let otherBridgeId = '';
	let homeBridgeId = '';

	const putAllowlist = async (
		people: readonly Person[],
		forBridge: string = bridgeId,
		serverName: string = SERVER_NAME,
		tenantName: string = ONYX.name
	): Promise<void> => {
		for (const person of people) homeserver.knowAccount(`@${person.uid}:${serverName}`);
		const put = await platform.callApi(
			'PUT',
			`/bridges/${forBridge}/allowlist`,
			people.map((person) => entry(person, serverName, tenantName))
		);
		if (put.status !== 200) throw new Error(`The allowlist answered ${String(put.status)}`);
	};
	const readTenant = async (forBridge: string = bridgeId): Promise<ViewedTenant | undefined> =>
		(
			(await platform.callApi('GET', `/bridges/${forBridge}`)).body as {
				tenants: { partners: ViewedTenant[] };
			}
		).tenants.partners.find(({ id }) => id === ONYX.id);
	// A session of the tenant admin as far as the sign-in's answer: the URL it is asked for, its page before the
	// sign-in, and the redirect to the page that follows the session, which the browser then reads.
	const beginSession = async (
		ask: { readonly role: 'partner' } | { readonly tenantId: string },
		forBridge: string = bridgeId,
		admin: string = ONYX.admin
	): Promise<{ readonly before: string; readonly owner: Browser; readonly answered: Page }> => {
		const asked = await platform.callApi('POST', `/bridges/${forBridge}/connections`, ask);
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		const owner = new Browser();
		const opened = await owner.visit(url);
		const started = await owner.visit(`${url}/setup`);
		if (started.location === null) throw new Error(`No redirect, but ${String(started.status)}`);
		const callback = await answerOnboardingApp(started.location, admin, 'accept', owner);
		const answered = await followToPlatform(callback, {}, owner);
		for (const token of await microsoft.control.listIssuedTokens()) {
			platform.logGuard.addCanary(token);
		}
		if (answered.status !== 303)
			throw new Error(`The session did not start: ${String(answered.status)}`);
		return { before: opened.html, owner, answered };
	};
	// A session of the tenant admin, from the URL it is asked for to the page that says it ended, which
	// it gives, with the page before the sign-in.
	const runSession = async (
		ask: { readonly role: 'partner' } | { readonly tenantId: string },
		forBridge: string = bridgeId,
		admin: string = ONYX.admin
	): Promise<{ readonly before: string; readonly page: string }> => {
		const { before, owner, answered } = await beginSession(ask, forBridge, admin);
		const page = await followSetupPage(answered, owner);
		return { before, page: page.html };
	};
	const readAssigned = async (): Promise<ReadonlySet<string>> =>
		new Set(
			(await microsoft.control.listApplications(ONYX.id)).find(
				({ appId }) => appId === microsoft.clientId
			)?.assignedAccountIds ?? []
		);
	// The object id of a guest account that a session invited at the address.
	const findGuest = async (address: string): Promise<string> => {
		const invited = (await microsoft.control.listInvitations(ONYX.id)).filter(
			(invitation) => invitation.address === address
		);
		const last = invited.at(-1);
		if (last === undefined) throw new Error(`No guest account was invited at ${address}`);
		return last.invitedUserId;
	};
	const readRows = async () =>
		((await readTenantAccounts(platform.databaseUrl, bridgeId))[ONYX.id] ?? []).map(
			({ address, isAssigned, createdBySetup }) => ({ address, isAssigned, createdBySetup })
		);

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }],
				[OTHER_ORGANIZATION, { chartVersion: CHART_VERSION, domain: OTHER_SERVER_NAME }],
				[HOME_ORGANIZATION, { chartVersion: CHART_VERSION, domain: HOME_SERVER_NAME }]
			])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		for (const person of [ADA, CAL, DEE]) platform.logGuard.addCanary(person.address);
		platform.logGuard.addCanary(ONYX.admin);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		await microsoft.control.addTenant(ONYX.id, ONYX.name, [ONYX.domain]);
		await microsoft.control.addUser(ONYX.id, ONYX.admin, 'Member', [], null, true);
		for (const [organization, serverName] of [
			[ORGANIZATION, SERVER_NAME],
			[OTHER_ORGANIZATION, OTHER_SERVER_NAME]
		] as const) {
			const created = await platform.callApi('POST', '/bridges', {
				organizationId: organization,
				serverName,
				homeserverUrl: homeserver.url,
				twakeChatUrl: `https://chat.${serverName}`,
				tenants: {
					home: {
						id: randomUUID(),
						name: `Home of ${organization}`,
						emailDomains: ['contoso.test']
					},
					partners: []
				}
			});
			if (created.status !== 201)
				throw new Error(`The creation answered ${String(created.status)}`);
			const { id } = created.body as { id: string };
			if (organization === ORGANIZATION) bridgeId = id;
			else otherBridgeId = id;
			await signAgreement(platform, id);
		}
		// The first organization's tenant is connected by a session, which finds nobody, and its three people
		// are named, so that the session that follows invites and assigns them.
		await runSession({ role: 'partner' });
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
	}, 600_000);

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

	it('starts from a tenant whose session invited and assigned its three people', async () => {
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readAssigned()).toEqual(
			new Set([
				await findGuest(ADA.address),
				await findGuest(CAL.address),
				await findGuest(DEE.address)
			])
		);
		expect(await readRows()).toHaveLength(3);
	});

	it('removes the assignment of a person removed from the allowlist, keeps the guest account the session made, leaves the tenant done, and starts the bridge again for no one', async () => {
		await putAllowlist([CAL, DEE]);
		expect(await readTenant()).toMatchObject({
			setup: 'waiting',
			changes: [{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }]
		});
		const restarts = countReadinessRestarts(platform);
		const decisions = countSessionDecisions(platform);
		const invitations = (await microsoft.control.listInvitations(ONYX.id)).length;

		const { before, page } = await runSession({ tenantId: ONYX.id });

		// The page before the sign-in lists the account whose assignment the session removes.
		expect(before).toContain(`<code>${ADA.address}</code>`);
		expect(before).toContain(makePageText('fr', fr.update.leftIntro));
		await waitForSessionDecisions(platform, decisions + 1);
		expect(await readAssigned()).toEqual(
			new Set([await findGuest(CAL.address), await findGuest(DEE.address)])
		);
		expect((await microsoft.control.listInvitations(ONYX.id)).length).toBe(invitations);
		// The record: the account is not assigned any more, and the session made it, which a later session may
		// offer to delete.
		expect((await readRows()).find(({ address }) => address === ADA.address)).toEqual({
			address: ADA.address,
			isAssigned: false,
			createdBySetup: true
		});
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readTenant()).not.toHaveProperty('changes');
		expect(page).toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		// Nobody became ready: the bridge is kept as it is.
		expect(countReadinessRestarts(platform)).toBe(restarts);
	});

	it('prepares a person put back after the removal until the next session, which assigns the account that stayed, without a new invitation', async () => {
		const invitations = (await microsoft.control.listInvitations(ONYX.id)).length;
		await putAllowlist([ADA, CAL, DEE]);
		expect(await readTenant()).toMatchObject({
			setup: 'waiting',
			changes: [{ kind: 'person added', matrixUserId: `@ada:${SERVER_NAME}` }]
		});
		const restarts = countReadinessRestarts(platform);

		await runSession({ tenantId: ONYX.id });

		await waitForReadinessRestarts(platform, restarts + 1);
		expect(await readAssigned()).toEqual(
			new Set([
				await findGuest(ADA.address),
				await findGuest(CAL.address),
				await findGuest(DEE.address)
			])
		);
		expect((await microsoft.control.listInvitations(ONYX.id)).length).toBe(invitations);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	});

	it('takes a person put back before the removal for no departure, ready at once', async () => {
		await putAllowlist([CAL, DEE]);
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }
		]);

		await putAllowlist([ADA, CAL, DEE]);

		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readTenant()).not.toHaveProperty('changes');
		expect((await readRows()).every(({ isAssigned }) => isAssigned)).toBe(true);
	});

	it('removes nothing where an assignment of the session was refused, and removes it at the next session', async () => {
		// Eva has an account of the tenant's own domain, which the session finds and assigns.
		const eva = makePerson('eva', 'eva@onyx-partners.test');
		platform.logGuard.addCanary(eva.address);
		const evaAccount = await microsoft.control.addUser(ONYX.id, eva.address, 'Member');
		await putAllowlist([ADA, CAL, eva]);
		await microsoft.control.scriptSetupFault('assign', 403);

		const { page } = await runSession({ tenantId: ONYX.id });

		// Dee left and Eva was added, whose account the tenant already has: her assignment was refused, so that
		// the step was left, and Dee's account was not touched.
		expect(page).toContain(makePageText('fr', fr.setup.incomplete.assignment));
		expect(await readAssigned()).toContain(await findGuest(DEE.address));
		expect(await readAssigned()).not.toContain(evaAccount);
		expect(await readTenant()).toMatchObject({ setup: 'incomplete' });

		await runSession({ tenantId: ONYX.id });

		const assigned = await readAssigned();
		expect(assigned).toContain(evaAccount);
		expect(assigned).not.toContain(await findGuest(DEE.address));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
	});

	it('removes the earlier account of a person whose address changed once the account at the new address is assigned, and not before', async () => {
		const moved = makePerson('ada', 'ada.new@elsewhere.test');
		platform.logGuard.addCanary(moved.address);
		await putAllowlist([moved, CAL, DEE]);
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person added', matrixUserId: `@ada:${SERVER_NAME}` },
			{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }
		]);
		const earlier = await findGuest(ADA.address);
		// Microsoft refuses the invitation of the new address: the earlier account stays assigned, since the
		// person would be left without one that opens the bridge.
		await microsoft.control.blockInvitations(ONYX.id, 'unrecognized');
		const first = await runSession({ tenantId: ONYX.id });
		await microsoft.control.blockInvitations(ONYX.id, null);

		expect(await readAssigned()).toContain(earlier);
		expect(await readTenant()).toMatchObject({ setup: 'incomplete' });
		// The page of that session says that the earlier account stays assigned for now, and removed none.
		expect(first.page).toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(first.page).not.toContain(makePageText('fr', fr.setup.progress.unassigned(1)));

		const second = await runSession({ tenantId: ONYX.id });

		expect(second.page).toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		expect(second.page).not.toContain(makePageText('fr', fr.setup.progress.kept(1)));
		const assigned = await readAssigned();
		expect(assigned).toContain(await findGuest(moved.address));
		expect(assigned).not.toContain(earlier);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
	});

	it('keeps the account that an address passed to another Matrix account, which the next session records for the new one', async () => {
		const heir = makePerson('heir', CAL.address);
		await putAllowlist([ADA, heir, DEE]);
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person added', matrixUserId: `@heir:${SERVER_NAME}` }
		]);
		const account = await findGuest(CAL.address);

		const { page } = await runSession({ tenantId: ONYX.id });

		expect(await readAssigned()).toContain(account);
		expect(page).not.toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		const rows = await readTenantAccounts(platform.databaseUrl, bridgeId);
		expect((rows[ONYX.id] ?? []).find(({ address }) => address === CAL.address)?.matrixUserId).toBe(
			`@heir:${SERVER_NAME}`
		);
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
	});

	it('keeps the assignment of an account that an entry was corrected to another address of, whose record the session updates before it looks for departures', async () => {
		const upn = 'uno.upn@onyx-partners.test';
		const mail = 'uno.mail@onyx-partners.test';
		platform.logGuard.addCanary(upn);
		platform.logGuard.addCanary(mail);
		// The account is found at the new address, and a setup recorded it assigned at the earlier one.
		const account = await microsoft.control.addUser(ONYX.id, upn, 'Member');
		await microsoft.control.assignByHand(ONYX.id, microsoft.clientId, account);
		await saveAssignedAccount(
			platform.databaseUrl,
			bridgeId,
			ONYX.id,
			{ matrixUserId: `@uno:${SERVER_NAME}`, address: mail },
			{ accountId: account }
		);
		const uno = makePerson('uno', upn);
		await putAllowlist([ADA, CAL, DEE, uno]);
		// Until the session, the earlier address reads as a departure beside the new address, a person added.
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person added', matrixUserId: `@uno:${SERVER_NAME}` },
			{ kind: 'person left', matrixUserId: `@uno:${SERVER_NAME}` }
		]);

		await runSession({ tenantId: ONYX.id });

		expect(await readAssigned()).toContain(account);
		expect((await readRows()).find(({ address }) => address === upn)).toEqual({
			address: upn,
			isAssigned: true,
			createdBySetup: false
		});
		expect((await readRows()).some(({ address }) => address === mail)).toBe(false);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
	});

	it('keeps the assignment of an account that another organization’s allowlist still names in the tenant, says so only on the page that follows the session, and removes it once nobody names it', async () => {
		// The other organization connects the same tenant and names Ada's address under a Matrix account of its own.
		await runSession({ role: 'partner' }, otherBridgeId);
		const ada = makePerson('ada', ADA.address);
		await putAllowlist([ada], otherBridgeId, OTHER_SERVER_NAME);
		await runSession({ tenantId: ONYX.id }, otherBridgeId);
		const account = await findGuest(ADA.address);
		await putAllowlist([CAL, DEE]);
		// The answers of the first organization tell nothing of the other: the departure is listed as before.
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }
		]);

		const first = await runSession({ tenantId: ONYX.id });

		expect(await readAssigned()).toContain(account);
		expect(first.before).not.toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(first.page).toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(first.page).not.toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		// Nothing was recorded of it: the departure is a change waiting still, as the answer says.
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }
		]);
		const trace = JSON.stringify(
			(await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`)).body
		);
		expect(trace).not.toContain(OTHER_ORGANIZATION);

		// The other organization no longer names the address: the first session that follows removes it.
		await putAllowlist([], otherBridgeId, OTHER_SERVER_NAME);
		const second = await runSession({ tenantId: ONYX.id });

		expect(await readAssigned()).not.toContain(account);
		expect(second.page).toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	});

	it('keeps the assignment of a person who is put back while the session runs, which the allowlist read again before each removal shows', async () => {
		// Ada is assigned again, as the tests above left her to the session that follows, then leaves.
		const account = await findGuest(ADA.address);
		await putAllowlist([ADA, CAL, DEE]);
		await runSession({ tenantId: ONYX.id });
		expect(await readAssigned()).toContain(account);
		await putAllowlist([CAL, DEE]);
		// The session stands at the listing of the assignments, where a long session spends its time.
		await microsoft.control.holdSetupCall('listAssignments');
		const { owner, answered } = await beginSession({ tenantId: ONYX.id });
		const pageUrl = answered.location;
		if (pageUrl === null) throw new Error('No page follows the session');
		await waitForValue(async () => {
			const held = await owner.visit(pageUrl);
			return held.html.includes(makeStepLine('fr', 'assignment', 'running')) ? held : null;
		}, 'the session to stand at its assignments');

		await putAllowlist([ADA, CAL, DEE]);
		await microsoft.control.releaseSetupCalls();
		const page = await followSetupPage(answered, owner);

		expect(await readAssigned()).toContain(account);
		expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readTenant()).not.toHaveProperty('changes');
	});

	it('removes the assignments of the people who left in a home tenant where another person has no account, which leaves the step as it leaves it today', async () => {
		const alice = makePerson('alice', 'alice@contoso-home.test');
		const bob = makePerson('bob', 'bob@contoso-home.test');
		const cara = makePerson('cara', 'cara@contoso-home.test');
		for (const person of [alice, bob, cara]) platform.logGuard.addCanary(person.address);
		platform.logGuard.addCanary(CONTOSO.admin);
		await microsoft.control.addTenant(CONTOSO.id, CONTOSO.name, [CONTOSO.domain]);
		await microsoft.control.addUser(CONTOSO.id, CONTOSO.admin, 'Member', [], null, true);
		const accounts = new Map<string, string>();
		for (const person of [alice, bob]) {
			accounts.set(
				person.uid,
				await microsoft.control.addUser(CONTOSO.id, person.address, 'Member')
			);
		}
		// The tenant holds the app, assigned to Alice and to Bob, as a session left it.
		await microsoft.control.consentIndividually(CONTOSO.id, microsoft.clientId, 1);
		for (const id of accounts.values()) {
			await microsoft.control.assignByHand(CONTOSO.id, microsoft.clientId, id);
		}
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: HOME_ORGANIZATION,
			serverName: HOME_SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${HOME_SERVER_NAME}`,
			tenants: {
				home: { id: CONTOSO.id, name: CONTOSO.name, emailDomains: [CONTOSO.domain] },
				partners: []
			}
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		homeBridgeId = (created.body as { id: string }).id;
		await saveTenantSetup(platform.databaseUrl, homeBridgeId, CONTOSO.id, {
			state: 'done',
			failedStep: null
		});
		for (const person of [alice, bob]) {
			await saveAssignedAccount(
				platform.databaseUrl,
				homeBridgeId,
				CONTOSO.id,
				{ matrixUserId: `@${person.uid}:${HOME_SERVER_NAME}`, address: person.address },
				{ accountId: accounts.get(person.uid) ?? '' }
			);
		}
		// Bob left, and Cara was added, whose address no account carries.
		await putAllowlist([alice, cara], homeBridgeId, HOME_SERVER_NAME, CONTOSO.name);

		const { page } = await runSession({ tenantId: CONTOSO.id }, homeBridgeId, CONTOSO.admin);

		const assigned = new Set(
			(await microsoft.control.listApplications(CONTOSO.id)).find(
				({ appId }) => appId === microsoft.clientId
			)?.assignedAccountIds ?? []
		);
		expect(assigned).toEqual(new Set([accounts.get('alice')]));
		expect(page).toContain(makePageText('fr', fr.setup.progress.unassigned(1)));
		expect(page).toContain(makeStepLine('fr', 'assignment', 'left'));
		expect(page).toContain(makePersonLine('fr', cara.address, 'no account'));
		const home = (
			(await platform.callApi('GET', `/bridges/${homeBridgeId}`)).body as {
				tenants: { home: { setup: string; stepsLeft?: { step: string; roles: string[] }[] } };
			}
		).tenants.home;
		expect(home).toMatchObject({
			setup: 'incomplete',
			stepsLeft: [{ step: 'assignment', roles: [] }]
		});
	});

	it('removes the assignment in the tenant that an entry stops naming, in that tenant only, and offers the account’s deletion there and not in the tenant that the entry keeps', async () => {
		// Ada has an account in a second tenant of the bridge too, which her entry names with the first.
		platform.logGuard.addCanary(JADE.admin);
		await microsoft.control.addTenant(JADE.id, JADE.name, [JADE.domain]);
		await microsoft.control.addUser(JADE.id, JADE.admin, 'Member', [], null, true);
		await runSession({ role: 'partner' }, bridgeId, JADE.admin);
		const putEntries = async (adaTenants: readonly string[]): Promise<void> => {
			const put = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, [
				{ ...entry(ADA), tenants: adaTenants },
				entry(CAL),
				entry(DEE)
			]);
			if (put.status !== 200) throw new Error(`The allowlist answered ${String(put.status)}`);
		};
		const readTenantOf = async (tenantId: string): Promise<ViewedTenant | undefined> =>
			(
				(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
					tenants: { partners: ViewedTenant[] };
				}
			).tenants.partners.find(({ id }) => id === tenantId);
		const readAssignedIn = async (tenantId: string): Promise<ReadonlySet<string>> =>
			new Set(
				(await microsoft.control.listApplications(tenantId)).find(
					({ appId }) => appId === microsoft.clientId
				)?.assignedAccountIds ?? []
			);
		await putEntries([ONYX.name, JADE.name]);
		await runSession({ tenantId: JADE.id }, bridgeId, JADE.admin);
		const jadeAccount = (await microsoft.control.listInvitations(JADE.id))
			.filter(({ address }) => address === ADA.address)
			.at(-1)?.invitedUserId;
		const onyxAccount = await findGuest(ADA.address);
		if (jadeAccount === undefined)
			throw new Error('No guest account was invited in the second tenant');
		expect(await readAssignedIn(JADE.id)).toContain(jadeAccount);
		expect(await readAssignedIn(ONYX.id)).toContain(onyxAccount);
		expect(await readTenantOf(JADE.id)).toMatchObject({ setup: 'done' });
		expect(await readTenantOf(ONYX.id)).toMatchObject({ setup: 'done' });

		// Her entry keeps the first tenant and stops naming the second.
		await putEntries([ONYX.name]);

		expect(await readTenantOf(JADE.id)).toMatchObject({
			setup: 'waiting',
			changes: [{ kind: 'person left', matrixUserId: `@ada:${SERVER_NAME}` }]
		});
		expect(await readTenantOf(ONYX.id)).toMatchObject({ setup: 'done' });
		expect(await readTenantOf(ONYX.id)).not.toHaveProperty('changes');
		// The page of the tenant that keeps her offers nothing for her, neither an assignment to remove nor an account to delete.
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {
			tenantId: ONYX.id
		});
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		expect((await new Browser().visit(url)).html).not.toContain(`<code>${ADA.address}</code>`);

		const { before } = await runSession({ tenantId: JADE.id }, bridgeId, JADE.admin);

		// The session of the second tenant removes her assignment there, and its page offers her account.
		expect(before).toContain(`<code>${ADA.address}</code>`);
		expect(before).toContain(makePageText('fr', fr.update.deleteTitle));
		expect(await readAssignedIn(JADE.id)).not.toContain(jadeAccount);
		expect(await readAssignedIn(ONYX.id)).toContain(onyxAccount);
		expect(await readTenantOf(JADE.id)).toMatchObject({ setup: 'done' });
		expect(await readTenantOf(JADE.id)).not.toHaveProperty('changes');
		expect(await readTenantOf(ONYX.id)).toMatchObject({ setup: 'done' });
		expect(await readTenantOf(ONYX.id)).not.toHaveProperty('changes');
	});
});
