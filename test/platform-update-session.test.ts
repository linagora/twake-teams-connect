import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import {
	GRANT_SCOPE,
	INVITE_SCOPE,
	SESSION_SCOPES
} from '../src/platform/connections/setup-microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { LANGUAGES } from './harness/languages.js';
import { makeStepLine as makeSetupStepLine } from './harness/setup-page.js';
import {
	endSetupByHand,
	expireConnection,
	leaveSetupAtItsCleanup,
	leaveSetupRunning,
	readTenantAccounts,
	removeTenantSetup,
	setBridgeAllowlist
} from './harness/postgres.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-update-session';
const SERVER_NAME = `${ORGANIZATION}.example.com`;

interface Tenant {
	readonly id: string;
	readonly name: string;
	readonly domain: string;
	readonly admin: string;
}

function makeTenant(name: string, domain: string): Tenant {
	return { id: randomUUID(), name, domain, admin: `admin.of.${domain}@${domain}` };
}

// Two partner tenants that connect through their connection URLs, and set the people up.
const FABRIKAM = makeTenant('Fabrikam Partners', 'fabrikam.test');
const TAILWIND = makeTenant('Tailwind Partners', 'tailwind.test');

interface Person {
	readonly uid: string;
	readonly address: string;
	readonly tenant: Tenant;
}

function makePerson(uid: string, tenant: Tenant): Person {
	return { uid, address: `${uid}.person@elsewhere.test`, tenant };
}

// Fabrikam's first session invites Ada, and finds the guest account that Grace has; Hedy, Joan and Kay are
// added after it. Tailwind's first session meets a refusal of the grant; Iris is its person, Mary is added.
const ADA = makePerson('ada', FABRIKAM);
const GRACE = makePerson('grace', FABRIKAM);
const HEDY = makePerson('hedy', FABRIKAM);
const JOAN = makePerson('joan', FABRIKAM);
const KAY = makePerson('kay', FABRIKAM);
const IRIS = makePerson('iris', TAILWIND);
const MARY = makePerson('mary', TAILWIND);

const fr = CATALOGUES.fr.connection;

function makeMatrixUserId(person: Person): string {
	return `@${person.uid}:${SERVER_NAME}`;
}

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

interface PendingConnection {
	readonly id: string;
	readonly role: string;
	readonly tenantId: string | null;
	readonly failure: { readonly reason: string } | null;
}

function readLocation(page: Page): URL {
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

// The state of a step on the page that follows a session, as the page words it.
function makeStepLine(
	step: keyof typeof fr.setup.progress.steps,
	state: keyof typeof fr.setup.progress.states
): string {
	return makeSetupStepLine('fr', step, state);
}

const ALL_STEPS = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'requirement',
	'cleanup'
] as const;

describe('an update URL applies the changes waiting in a tenant that a session set up', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	const accountIds = new Map<string, string>();

	const matrixOf = (...people: readonly Person[]) => people.map(makeMatrixUserId);
	const setAllowlist = (people: readonly Person[]): Promise<void> =>
		setBridgeAllowlist(
			platform.databaseUrl,
			bridgeId,
			people.map((person) => ({
				matrixUserId: makeMatrixUserId(person),
				email: person.address,
				tenants: [person.tenant.name]
			}))
		);
	const readRecords = async (): Promise<TracedRecord[]> =>
		(
			(await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`)).body as {
				records: TracedRecord[];
			}
		).records.reverse();
	const readTenant = async (tenant: Tenant) =>
		(
			(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
				tenants: {
					partners: {
						id: string;
						setup: string;
						changes?: { kind: string; matrixUserId: string }[];
					}[];
				};
			}
		).tenants.partners.find(({ id }) => id === tenant.id);
	const listPending = async (): Promise<PendingConnection[]> =>
		(
			(await platform.callApi('GET', `/bridges/${bridgeId}/connections`)).body as {
				connections: PendingConnection[];
			}
		).connections;
	const ask = async (
		body: { readonly role: 'partner' } | { readonly tenantId: string }
	): Promise<{ readonly id: string; readonly url: string }> => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, body);
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { id, url } = asked.body as { id: string; url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return { id, url };
	};
	const askUpdate = (tenant: Tenant) => ask({ tenantId: tenant.id });
	// Every token Microsoft issued, and the codes and states that went through the browser, are
	// canaries: no log line may hold one.
	const hideIssuedTokens = async (...pages: readonly Page[]): Promise<void> => {
		for (const token of await microsoft.control.listIssuedTokens()) {
			platform.logGuard.addCanary(token);
		}
		for (const { location } of pages) {
			for (const name of ['state', 'code']) {
				const value = location?.searchParams.get(name);
				if (value !== null && value !== undefined) platform.logGuard.addCanary(value);
			}
		}
	};
	// The tenant admin goes through the URL's onboarding sign-in as the account, and Microsoft's answer
	// reaches the platform: the page that follows the session, or the page that refuses it.
	const goThrough = async (
		url: string,
		account: string,
		decision: 'accept' | 'decline' = 'accept'
	): Promise<{ readonly authorize: URL; readonly answered: Page; readonly owner: Browser }> => {
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		const authorize = readLocation(started);
		const callback = await answerOnboardingApp(authorize, account, decision, owner);
		await hideIssuedTokens(started, callback);
		const answered = await followToPlatform(callback, {}, owner);
		return { authorize, answered, owner };
	};
	const runToItsEnd = async (url: string, account: string): Promise<Page> => {
		const { answered, owner } = await goThrough(url, account);
		expect(answered.status).toBe(303);
		return followSetupPage(answered, owner);
	};
	const findApp = async (tenant: Tenant) =>
		(await microsoft.control.listApplications(tenant.id)).find(
			({ appId }) => appId === microsoft.clientId
		);
	const holdsOnboardingApp = async (tenant: Tenant): Promise<boolean> =>
		(await microsoft.control.listApplications(tenant.id)).some(
			({ appId }) => appId === microsoft.onboardingApp?.clientId
		);
	const takeSnapshot = async (tenant: Tenant) => ({
		applications: await microsoft.control.listApplications(tenant.id),
		invitations: await microsoft.control.listInvitations(tenant.id)
	});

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
		for (const person of [ADA, GRACE, HEDY, JOAN, KAY, IRIS, MARY]) {
			platform.logGuard.addCanary(person.address);
		}
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [FABRIKAM, TAILWIND]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, [tenant.domain]);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
			platform.logGuard.addCanary(tenant.admin);
		}
		// Grace has a guest account in Fabrikam before its session.
		accountIds.set(
			GRACE.address,
			await microsoft.control.addUser(FABRIKAM.id, GRACE.address, 'Guest')
		);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);

		// The first sessions, through connection URLs: Fabrikam's does everything, Tailwind's meets a
		// refusal of the grant, which leaves it incomplete.
		await setAllowlist([ADA, GRACE]);
		const fabrikam = await ask({ role: 'partner' });
		await runToItsEnd(fabrikam.url, FABRIKAM.admin);
		await setAllowlist([ADA, GRACE, IRIS]);
		await microsoft.control.scriptSetupFault('grant', 403);
		const tailwind = await ask({ role: 'partner' });
		await runToItsEnd(tailwind.url, TAILWIND.admin);
	}, 600_000);

	afterEach(async () => {
		await microsoft.control.releaseSetupCalls();
		await microsoft.control.clearFaults();
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('starts from the tenants that the first sessions left, one done and one incomplete at its grant', async () => {
		expect((await readTenant(FABRIKAM))?.setup).toBe('done');
		expect((await readTenant(TAILWIND))?.setup).toBe('incomplete');
		expect((await findApp(TAILWIND))?.grants).toEqual([]);
		expect((await findApp(FABRIKAM))?.grants).toHaveLength(1);
	});

	it('lists the changes waiting before the sign-in, asks only for the permissions that they need, refuses an account of another tenant and changes nothing in either, then applies every change', async () => {
		await setAllowlist([ADA, GRACE, HEDY, IRIS]);
		expect(await readTenant(FABRIKAM)).toMatchObject({
			setup: 'waiting',
			changes: [{ kind: 'person added', matrixUserId: makeMatrixUserId(HEDY) }]
		});
		const before = (await readRecords()).length;

		const { id, url } = await askUpdate(FABRIKAM);
		const token = new URL(url).pathname.split('/').at(-1) ?? '';
		const page = await new Browser().visit(url);

		// The page lists the changes before the sign-in, says why Microsoft asks again, and lists the
		// permissions that this session asks for: none to grant, since the grant stands, and the one to invite.
		const scopes = [...SESSION_SCOPES, INVITE_SCOPE];
		expect(page.status).toBe(200);
		for (const text of [
			fr.update.title,
			fr.update.changesIntro.partner,
			fr.update.again,
			fr.setup.roles
		]) {
			expect(page.html).toContain(makePageText('fr', text));
		}
		expect(page.html).toContain(`<code>${HEDY.address}</code>`);
		for (const address of [ADA.address, GRACE.address, IRIS.address]) {
			expect(page.html).not.toContain(address);
		}
		for (const scope of scopes) expect(page.html).toContain(`<code>${scope}</code>`);
		// The permission to grant is no permission of this session's list: the sentence of the optional boxes
		// names it, for the session that ticks one.
		expect(page.html).not.toContain(`<code>${GRANT_SCOPE}</code>`);
		// Its only way goes to the onboarding app, through the form of its optional boxes, and it has none
		// by hand.
		expect(page.html).toContain(`<form method="get" action="/connect/${token}/setup">`);
		expect(page.html).not.toContain(`/connect/${token}/consent`);
		for (const language of LANGUAGES) {
			const localized = await new Browser().visit(url, { 'accept-language': language });
			expect(localized.html, language).toContain(
				makePageText(language, CATALOGUES[language].connection.update.title)
			);
			expect(localized.html, language).toContain(`<code>${HEDY.address}</code>`);
		}

		// An account of another tenant signs in: the platform refuses it before it writes anything in
		// either tenant, without naming either, and the URL still serves.
		const fabrikamBefore = await takeSnapshot(FABRIKAM);
		const tailwindBefore = await takeSnapshot(TAILWIND);
		const accountsBefore = await readTenantAccounts(platform.databaseUrl, bridgeId);
		const wrong = await goThrough(url, TAILWIND.admin);
		expect(wrong.answered.status).toBe(403);
		expect(wrong.answered.html).toContain(
			makePageText('fr', fr.updateFailures['other tenant'].title)
		);
		for (const secret of [
			FABRIKAM.id,
			FABRIKAM.name,
			FABRIKAM.domain,
			TAILWIND.id,
			TAILWIND.name,
			TAILWIND.domain
		]) {
			expect(wrong.answered.html).not.toContain(secret);
		}
		expect(await takeSnapshot(FABRIKAM)).toEqual(fabrikamBefore);
		expect(await takeSnapshot(TAILWIND)).toEqual(tailwindBefore);
		expect(await holdsOnboardingApp(TAILWIND)).toBe(false);
		// Nor did the platform record anything of either tenant's accounts and setups.
		expect(await readTenantAccounts(platform.databaseUrl, bridgeId)).toEqual(accountsBefore);
		expect(await readTenant(FABRIKAM)).toMatchObject({ setup: 'waiting' });
		expect((await readTenant(TAILWIND))?.setup).toBe('incomplete');
		expect((await listPending()).find((connection) => connection.id === id)).toMatchObject({
			role: 'partner',
			tenantId: FABRIKAM.id,
			failure: { reason: 'other tenant' }
		});

		// The right account applies them.
		const right = await goThrough(url, FABRIKAM.admin);
		expect(right.authorize.searchParams.get('scope')?.split(' ')).toEqual(scopes);
		expect(right.answered.status).toBe(303);
		const ended = await followSetupPage(right.answered, right.owner);
		for (const step of ALL_STEPS) expect(ended.html).toContain(makeStepLine(step, 'done'));
		expect(ended.html).toContain(makePageText('fr', fr.update.done));
		expect(ended.html).toContain(makePageText('fr', fr.setup.progress.invited(1)));
		expect(ended.html).toContain(makePageText('fr', fr.setup.progress.assigned(1, 1)));
		// Nothing of what a first session says of the bridge, and nothing left to do by hand.
		for (const text of [
			...Object.values(fr.progress),
			fr.setup.done,
			fr.setup.progress.nobody.partner,
			fr.leftIntro,
			fr.assignStep,
			fr.inviteStep
		]) {
			expect(ended.html).not.toContain(makePageText('fr', text));
		}

		// Hedy has a guest account, assigned, beside the accounts that were; the grant stands; nothing of
		// the onboarding app stays.
		const invitations = await microsoft.control.listInvitations(FABRIKAM.id);
		expect(invitations.map(({ address }) => address).sort()).toEqual(
			[ADA.address, HEDY.address].sort()
		);
		const hedyId = invitations.find(({ address }) => address === HEDY.address)?.invitedUserId;
		const adaId = invitations.find(({ address }) => address === ADA.address)?.invitedUserId;
		const app = await findApp(FABRIKAM);
		expect([...(app?.assignedAccountIds ?? [])].sort()).toEqual(
			[adaId, accountIds.get(GRACE.address), hedyId].sort()
		);
		expect(app?.assignmentRequired).toBe(true);
		expect(app?.grants).toHaveLength(1);
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[FABRIKAM.id] ?? [];
		expect(kept.map(({ matrixUserId }) => matrixUserId)).toEqual(matrixOf(ADA, GRACE, HEDY).sort());
		expect(kept.every(({ isAssigned }) => isAssigned)).toBe(true);
		expect(kept.find(({ address }) => address === HEDY.address)?.createdBySetup).toBe(true);
		expect(await readTenant(FABRIKAM)).toMatchObject({ setup: 'done' });
		expect((await readTenant(FABRIKAM))?.changes).toBeUndefined();

		// The trace: the ask, the refusal, the use and the end, which name the tenant of the URL alone.
		const records = (await readRecords()).slice(before);
		expect(
			records.map(({ action, outcome, step, reason }) => [action, outcome, step, reason])
		).toEqual([
			['connection.ask', 'done', null, null],
			['connection.use', 'failed', 'onboarding', 'other tenant'],
			['connection.use', 'done', null, null],
			['tenant.setup', 'done', null, null]
		]);
		for (const record of records) {
			const tenants = record.targets
				.filter(({ kind }) => kind === 'tenant')
				.map(({ id: tenantId }) => tenantId);
			expect(tenants).toEqual([FABRIKAM.id]);
		}
		expect(records[2]?.targets).toContainEqual({ kind: 'connection', id, change: 'removed' });

		// It served once: it is no longer listed, and its page says it was used.
		expect((await listPending()).some((connection) => connection.id === id)).toBe(false);
		const again = await new Browser().visit(url);
		expect(again.status).toBe(410);
		expect(again.html).toContain(makePageText('fr', fr.updateFailures.used.title));
	}, 300_000);

	it('changes nothing for an answer of Microsoft that reaches another browser, nor for a URL that was revoked meanwhile', async () => {
		const { id, url } = await askUpdate(FABRIKAM);
		const before = await takeSnapshot(FABRIKAM);
		const recordsBefore = (await readRecords()).length;
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		const callback = await answerOnboardingApp(
			readLocation(started),
			FABRIKAM.admin,
			'accept',
			owner
		);
		await hideIssuedTokens(started, callback);
		// The page says so in an update URL's own words: a connection URL's say that no tenant is connected.
		const elsewhere = await followToPlatform(callback, {}, new Browser());
		expect(elsewhere.status).toBe(403);
		expect(elsewhere.html).toContain(
			makePageText('fr', fr.updateFailures['other browser'].message)
		);
		expect(
			(await platform.callApi('DELETE', `/bridges/${bridgeId}/connections/${id}`)).status
		).toBe(200);

		const answered = await followToPlatform(callback, {}, owner);

		expect(answered.status).toBe(410);
		expect(answered.html).toContain(makePageText('fr', fr.updateFailures.revoked.title));
		expect((await takeSnapshot(FABRIKAM)).invitations).toEqual(before.invitations);
		expect((await findApp(FABRIKAM))?.assignedAccountIds).toEqual(
			before.applications.find(({ appId }) => appId === microsoft.clientId)?.assignedAccountIds
		);
		expect((await readTenant(FABRIKAM))?.setup).toBe('done');
		expect(
			(await readRecords())
				.slice(recordsBefore)
				.map(({ action, outcome, reason }) => [action, outcome, reason])
		).toEqual([
			['connection.use', 'failed', 'other browser'],
			['connection.revoke', 'done', null],
			['connection.use', 'failed', 'revoked']
		]);
	}, 120_000);

	it('serves nothing through an update URL that expired: its page says so in an update URL’s words, offers no sign-in, and nothing is written in the tenant', async () => {
		const { id, url } = await askUpdate(FABRIKAM);
		const before = await takeSnapshot(FABRIKAM);
		const tenantBefore = await readTenant(FABRIKAM);
		const recordsBefore = (await readRecords()).length;
		await expireConnection(platform.databaseUrl, id);

		const page = await new Browser().visit(url);
		const started = await new Browser().visit(`${url}/setup`);

		// Each answer is the page of an update URL that expired, and none sends the browser to Microsoft.
		for (const answer of [page, started]) {
			expect(answer.status).toBe(410);
			expect(answer.location).toBeNull();
			expect(answer.html).toContain(makePageText('fr', fr.updateFailures.expired.title));
		}
		for (const language of LANGUAGES) {
			const localized = await new Browser().visit(url, { 'accept-language': language });
			expect(localized.status, language).toBe(410);
			expect(localized.html, language).toContain(
				makePageText(language, CATALOGUES[language].connection.updateFailures.expired.title)
			);
		}
		// Nothing was written in the tenant, whose applications and invitations are as they were, nor in the
		// platform's record of it, and the trace tells the refused attempts and no session.
		expect(await takeSnapshot(FABRIKAM)).toEqual(before);
		expect(await readTenant(FABRIKAM)).toEqual(tenantBefore);
		const records = (await readRecords()).slice(recordsBefore);
		expect(records.length).toBeGreaterThan(0);
		for (const { action, outcome, reason } of records) {
			expect([action, outcome, reason]).toEqual(['connection.use', 'failed', 'expired']);
		}
	}, 120_000);

	it('refuses a second session while one runs in the tenant, leaves the onboarding app to the one that runs, and serves the second URL again once it ended', async () => {
		await setAllowlist([ADA, GRACE, HEDY, JOAN, IRIS]);
		const first = await askUpdate(FABRIKAM);
		const second = await askUpdate(FABRIKAM);
		const connection = await ask({ role: 'partner' });
		// Microsoft takes long over the first invitation: the first session stands at that step.
		await microsoft.control.holdSetupCall('invite');
		const running = await goThrough(first.url, FABRIKAM.admin);
		expect(running.answered.status).toBe(303);
		const pageUrl = readLocation(running.answered);
		platform.logGuard.addCanary(pageUrl.pathname.split('/').at(-1) ?? '');
		await waitForValue(async () => {
			const held = await running.owner.visit(pageUrl);
			return held.html.includes(makeStepLine('invitation', 'running')) ? held : null;
		}, 'the first session to stand at its invitation');
		const recordsBefore = (await readRecords()).length;

		// The second session is refused, and the URL stays as it was.
		const refused = await goThrough(second.url, FABRIKAM.admin);

		expect(refused.answered.status).toBe(409);
		expect(refused.answered.html).toContain(makePageText('fr', fr.failures['setup running'].title));
		expect((await listPending()).find((pending) => pending.id === second.id)).toMatchObject({
			tenantId: FABRIKAM.id,
			failure: { reason: 'setup running' }
		});
		// The first session works through the onboarding app: the refused one leaves it in the tenant.
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(true);
		// So does a connection URL that is refused because its tenant is connected already.
		const connected = await goThrough(connection.url, FABRIKAM.admin);
		expect(connected.answered.status).toBe(409);
		expect(connected.answered.html).toContain(
			makePageText('fr', fr.failures['already connected'].title)
		);
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(true);
		expect(
			(await readRecords())
				.slice(recordsBefore)
				.map(({ action, outcome, step, reason }) => [action, outcome, step, reason])
		).toEqual([
			['connection.use', 'failed', 'onboarding', 'setup running'],
			['connection.use', 'failed', 'onboarding', 'already connected']
		]);

		// The first session ends done, and nothing of the onboarding app stays.
		await microsoft.control.releaseSetupCalls();
		const ended = await followSetupPage(running.answered, running.owner);
		for (const step of ALL_STEPS) expect(ended.html).toContain(makeStepLine(step, 'done'));
		expect(ended.html).toContain(makePageText('fr', fr.update.done));
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
		expect((await readTenant(FABRIKAM))?.setup).toBe('done');
		const invitations = await microsoft.control.listInvitations(FABRIKAM.id);
		expect(invitations.map(({ address }) => address)).toContain(JOAN.address);

		// The second URL still serves: its session has nothing left to apply, and ends done.
		const third = await runToItsEnd(second.url, FABRIKAM.admin);
		for (const step of ALL_STEPS) expect(third.html).toContain(makeStepLine(step, 'done'));
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
	}, 300_000);

	it('deletes the onboarding app that its consent made where the session that runs has done its cleanup already, which nothing else would delete', async () => {
		await leaveSetupAtItsCleanup(platform.databaseUrl, bridgeId, FABRIKAM.id);
		const { id, url } = await askUpdate(FABRIKAM);

		const refused = await goThrough(url, FABRIKAM.admin);

		expect(refused.answered.status).toBe(409);
		expect(refused.answered.html).toContain(makePageText('fr', fr.failures['setup running'].title));
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
		expect((await listPending()).some((pending) => pending.id === id)).toBe(true);
		await endSetupByHand(platform.databaseUrl, bridgeId, FABRIKAM.id);
	}, 120_000);

	it('takes a session that started longer ago than a session runs, and wrote no end, as one that does not run', async () => {
		await leaveSetupRunning(platform.databaseUrl, bridgeId, FABRIKAM.id, 2);
		const { url } = await askUpdate(FABRIKAM);

		const ended = await runToItsEnd(url, FABRIKAM.admin);

		for (const step of ALL_STEPS) expect(ended.html).toContain(makeStepLine(step, 'done'));
		expect((await readTenant(FABRIKAM))?.setup).toBe('done');
	}, 180_000);

	it('redeems the code for the permissions that its sign-in asked for, whatever the allowlist became meanwhile, and leaves the step that they do not allow', async () => {
		await setAllowlist([ADA, GRACE, HEDY, JOAN, IRIS, MARY]);
		const { url } = await askUpdate(FABRIKAM);
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		const authorize = readLocation(started);
		// Nobody waits, so that the sign-in asks for no right to invite.
		expect(authorize.searchParams.get('scope')?.split(' ')).toEqual([...SESSION_SCOPES]);
		const callback = await answerOnboardingApp(authorize, FABRIKAM.admin, 'accept', owner);
		await hideIssuedTokens(started, callback);
		// A person is added to the allowlist before Microsoft's answer reaches the platform.
		await setAllowlist([ADA, GRACE, HEDY, JOAN, KAY, IRIS, MARY]);

		const answered = await followToPlatform(callback, {}, owner);
		expect(answered.status).toBe(303);
		const ended = await followSetupPage(answered, owner);

		// The token has no right to invite, as the sign-in asked: the invitation is left, and nobody is invited.
		expect(ended.html).toContain(makeStepLine('invitation', 'left'));
		const invitations = await microsoft.control.listInvitations(FABRIKAM.id);
		expect(invitations.map(({ address }) => address)).not.toContain(KAY.address);
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
		expect((await readTenant(FABRIKAM))?.setup).toBe('incomplete');
		// The next update URL finishes it, asking for the right this time.
		const next = await askUpdate(FABRIKAM);
		const page = await new Browser().visit(next.url);
		expect(page.html).toContain(`<code>${INVITE_SCOPE}</code>`);
		const finished = await runToItsEnd(next.url, FABRIKAM.admin);
		for (const step of ALL_STEPS) expect(finished.html).toContain(makeStepLine(step, 'done'));
		expect(
			(await microsoft.control.listInvitations(FABRIKAM.id)).map(({ address }) => address)
		).toContain(KAY.address);
		expect((await readTenant(FABRIKAM))?.setup).toBe('done');
	}, 300_000);

	it('says that the tenant admin declined the onboarding app and changed nothing, and keeps the URL', async () => {
		const { id, url } = await askUpdate(TAILWIND);
		const before = await takeSnapshot(TAILWIND);

		const declined = await goThrough(url, TAILWIND.admin, 'decline');

		expect(declined.answered.status).toBe(400);
		expect(declined.answered.html).toContain(
			makePageText('fr', fr.updateFailures['consent refused'].title)
		);
		expect(declined.answered.html).toContain(
			makePageText('fr', `${fr.setup.missingRole} ${fr.setup.roles}`)
		);
		expect(await takeSnapshot(TAILWIND)).toEqual(before);
		expect((await listPending()).find((pending) => pending.id === id)).toMatchObject({
			tenantId: TAILWIND.id,
			failure: { reason: 'consent refused' }
		});
	}, 120_000);

	it('asks to grant the permissions of the LINAGORA app where the last session left it, and does it', async () => {
		await setAllowlist([ADA, GRACE, HEDY, JOAN, IRIS, MARY]);
		const { url } = await askUpdate(TAILWIND);
		const page = await new Browser().visit(url);
		const scopes = [...SESSION_SCOPES, GRANT_SCOPE, INVITE_SCOPE];
		for (const scope of scopes) expect(page.html).toContain(`<code>${scope}</code>`);

		const { authorize, answered, owner } = await goThrough(url, TAILWIND.admin);
		expect(authorize.searchParams.get('scope')?.split(' ')).toEqual(scopes);
		expect(answered.status).toBe(303);
		const ended = await followSetupPage(answered, owner);

		for (const step of ALL_STEPS) expect(ended.html).toContain(makeStepLine(step, 'done'));
		expect((await findApp(TAILWIND))?.grants).toHaveLength(1);
		expect(await holdsOnboardingApp(TAILWIND)).toBe(false);
		expect((await readTenant(TAILWIND))?.setup).toBe('done');
		const invitations = await microsoft.control.listInvitations(TAILWIND.id);
		expect(invitations.map(({ address }) => address).sort()).toEqual(
			[IRIS.address, MARY.address].sort()
		);
	}, 300_000);

	it('says that a tenant which no session sets up any more has nothing to update, and tells the trace why', async () => {
		const { id, url } = await askUpdate(TAILWIND);
		const recordsBefore = (await readRecords()).length;
		// The tenant is connected again by hand, which leaves no record of a session.
		await removeTenantSetup(platform.databaseUrl, bridgeId, TAILWIND.id);

		const page = await new Browser().visit(url);

		expect(page.status).toBe(409);
		expect(page.html).toContain(makePageText('fr', fr.failures['no tenant setup'].title));
		expect(
			(await readRecords())
				.slice(recordsBefore)
				.map(({ action, outcome, step, reason }) => [action, outcome, step, reason])
		).toEqual([['connection.use', 'failed', 'open', 'no tenant setup']]);
		expect((await listPending()).find((pending) => pending.id === id)).toMatchObject({
			failure: { reason: 'no tenant setup' }
		});
		for (const language of LANGUAGES) {
			const localized = await new Browser().visit(url, { 'accept-language': language });
			expect(localized.status, language).toBe(409);
			expect(localized.html, language).toContain(
				makePageText(language, CATALOGUES[language].connection.failures['no tenant setup'].title)
			);
		}
	}, 120_000);
});
