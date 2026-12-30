import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { GRANT_SCOPE, SESSION_SCOPES } from '../src/platform/connections/setup-microsoft.js';
import { SIGN_IN_SCOPES } from '../src/product/port.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, makeSubmissionUrl, readForm, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import {
	answerOnboardingApp,
	followSetupPage,
	followToPlatform,
	tenantAdminBrowser
} from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { setBridgeAllowlist } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { makePersonLine, makeStepLine as makeSetupStepLine } from './harness/setup-page.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-home-setup';
// A second organization, whose home tenant is the same Microsoft tenant: its session is the second that
// the tenant meets.
const SECOND_ORGANIZATION = 'org-home-setup-again';
// A third, with its own Microsoft tenant and no entry in its allowlist, as the first connection of an
// organization finds it: the allowlist can name no tenant before the bridge holds it.
const THIRD_ORGANIZATION = 'org-home-setup-empty';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const RESTART_TIMEOUT_MS = 300_000;

// The organization's tenant, whose Microsoft accounts the allowlist's people carry, each in a case
// of its own, and a partner's.
const HOME = {
	id: randomUUID(),
	name: 'Contoso Home',
	verifiedDomains: ['contoso.test'],
	admin: 'admin@contoso.test'
};
// Two partners: the first has its session while the home tenant's runs, the second has its session
// stopped by the platform's.
const PARTNER = {
	id: randomUUID(),
	name: 'Fabrikam Partners',
	verifiedDomains: ['fabrikam.test'],
	admin: 'admin@fabrikam.test'
};
const EMPTY_HOME = {
	id: randomUUID(),
	name: 'Northwind Home',
	verifiedDomains: ['northwind.test'],
	admin: 'admin@northwind.test'
};
const SECOND_PARTNER = {
	id: randomUUID(),
	name: 'Tailwind Partners',
	verifiedDomains: ['tailwind.test'],
	admin: 'admin@tailwind.test'
};
// Each person of the allowlist names the home tenant, and each has the account that their case needs.
const ALICE = 'alice@contoso.test'; // one account: assigned
const BOB = 'bob@contoso.test'; // one account: assigned
const CAROL = 'carol@contoso.test'; // no account: left
const DAVE = 'dave@contoso.test'; // a member and a guest account: left
const FRANK = 'frank@contoso.test'; // one account, assigned by hand before the session: kept
// An account of the tenant that no entry of the allowlist names.
const ERIN = 'erin@contoso.test';

const PEOPLE = [ALICE, BOB, CAROL, DAVE, FRANK];

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
}

const fr = CATALOGUES.fr.connection;

function readLocation(page: Page): URL {
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

// The state of a step on the page that follows a session, as the page words it.
function makeStepLine(
	language: keyof typeof CATALOGUES,
	step: keyof typeof fr.setup.progress.steps,
	state: keyof typeof fr.setup.progress.states
): string {
	return makeSetupStepLine(language, step, state);
}

describe('the platform sets a home tenant up and assigns the accounts of its allowlist', () => {
	let synapse: OrganizationSynapse;
	let secondSynapse: OrganizationSynapse;
	let thirdSynapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let secondBridgeId = '';
	let thirdBridgeId = '';
	let accountIds: Readonly<Record<string, string>> = {};
	// The browser that started the home tenant's session, and the address of its page.
	const homeOwner = new Browser();
	let homePageUrl: URL | null = null;

	const readRecords = async (): Promise<TracedRecord[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
		return (page.body as { records: TracedRecord[] }).records.reverse();
	};
	const readTenants = async (
		forBridge: string = bridgeId
	): Promise<{
		home?: { setup: string };
		partners: { id: string; setup: string }[];
	}> =>
		(
			(await platform.callApi('GET', `/bridges/${forBridge}`)).body as {
				tenants: { home?: { setup: string }; partners: { id: string; setup: string }[] };
			}
		).tenants;
	const waitForRecord = (action: string, count: number): Promise<TracedRecord[]> =>
		waitForValue(
			async () => {
				const found = (await readRecords()).filter((record) => record.action === action);
				return found.length >= count ? found : null;
			},
			`the trace to tell ${count} ${action}`,
			{ timeoutMs: RESTART_TIMEOUT_MS }
		);
	const askUrl = async (
		role: 'home' | 'partner',
		forBridge: string = bridgeId
	): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${forBridge}/connections`, { role });
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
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
	// The sign-in of an account to the bridge's own app, at Microsoft's page: what Microsoft says.
	const signInToBridge = async (
		account: string
	): Promise<'signed in' | 'not assigned' | 'other'> => {
		const url = new URL(`/${HOME.id}/oauth2/v2.0/authorize`, microsoft.authorityUrl);
		url.search = new URLSearchParams({
			client_id: microsoft.clientId,
			response_type: 'code',
			redirect_uri: `${microsoft.authorityUrl}/signin/callback`,
			scope: SIGN_IN_SCOPES.join(' '),
			state: 'link',
			code_challenge: 'challenge',
			code_challenge_method: 'S256'
		}).toString();
		const form = readForm((await tenantAdminBrowser.visit(url)).html, url);
		const answered = await tenantAdminBrowser.visit(makeSubmissionUrl(form, { login: account }));
		if (answered.location?.searchParams.has('code') === true) return 'signed in';
		return answered.html.includes('not assigned') ? 'not assigned' : 'other';
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		secondSynapse = await startOrganizationSynapse();
		thirdSynapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }],
				[SECOND_ORGANIZATION, { chartVersion: CHART_VERSION, synapse: secondSynapse }],
				[THIRD_ORGANIZATION, { chartVersion: CHART_VERSION, synapse: thirdSynapse }]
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
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [HOME, PARTNER, SECOND_PARTNER, EMPTY_HOME]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
		}
		const ids: Record<string, string> = {};
		for (const address of [ALICE, BOB, DAVE, FRANK, ERIN]) {
			ids[address] = await microsoft.control.addUser(HOME.id, address, 'Member');
		}
		// A second account at Dave's address, which a guest account of the tenant may carry.
		await microsoft.control.addUser(HOME.id, DAVE, 'Guest');
		accountIds = ids;
		// The addresses of the allowlist are canaries: no log line of the platform or its bridge holds one.
		for (const address of [
			...PEOPLE,
			ERIN,
			HOME.admin,
			PARTNER.admin,
			SECOND_PARTNER.admin,
			EMPTY_HOME.admin
		]) {
			platform.logGuard.addCanary(address);
		}
		// Accounts consented to the app each for themselves, as the accounts of a tenant do before
		// its admin consents for everyone, so that the tenant holds the app when its tenant admin
		// signs in, and Frank is assigned to it by hand.
		await microsoft.control.consentIndividually(HOME.id, microsoft.clientId, 1);
		await microsoft.control.assignByHand(HOME.id, microsoft.clientId, ids[FRANK] ?? '');
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
		const createdAgain = await platform.callApi('POST', '/bridges', {
			organizationId: SECOND_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: secondSynapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (createdAgain.status !== 201) {
			throw new Error(`The second creation answered ${createdAgain.status}`);
		}
		secondBridgeId = (createdAgain.body as { id: string }).id;
		await signAgreement(platform, secondBridgeId);
		const createdEmpty = await platform.callApi('POST', '/bridges', {
			organizationId: THIRD_ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: thirdSynapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (createdEmpty.status !== 201) {
			throw new Error(`The third creation answered ${createdEmpty.status}`);
		}
		thirdBridgeId = (createdEmpty.body as { id: string }).id;
		await signAgreement(platform, thirdBridgeId);
		// The allowlists name the home tenant by the name its organization will give it.
		for (const id of [bridgeId, secondBridgeId]) {
			await setBridgeAllowlist(
				platform.databaseUrl,
				id,
				PEOPLE.map((email, index) => ({
					matrixUserId: `@person${index}:${SERVER_NAME}`,
					email,
					tenants: [HOME.name]
				}))
			);
		}
	}, 300_000);

	afterEach(async () => {
		await microsoft.control.releaseSetupCalls();
		await microsoft.control.clearFaults();
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		await secondSynapse?.remove();
		await thirdSynapse?.remove();
		expect(failures).toEqual([]);
	});

	it(
		'follows a home tenant’s setup on a page that only the browser of the session reads, assigns the accounts that the allowlist names, requires assignment last, and names the people it left',
		async () => {
			const url = await askUrl('home');
			const owner = homeOwner;
			// Microsoft takes long over the first assignment: the setup stands at that step.
			await microsoft.control.holdSetupCall('assign');
			// A home tenant's page lists no right to invite guest accounts, and says nothing of them.
			const intro = await new Browser().visit(url);
			expect(intro.html).not.toContain('User.Invite.All');
			expect(intro.html).toContain(makePageText('fr', fr.setup.homeIntro));
			expect(intro.html).not.toContain(makePageText('fr', fr.setup.partnerIntro));

			const started = await owner.visit(`${url}/setup`);
			// Its session asks for no right to invite, and none over teams.
			expect(readLocation(started).searchParams.get('scope')?.split(' ')).toEqual([
				...SESSION_SCOPES,
				GRANT_SCOPE
			]);
			const [legCookie] = started.headers.getSetCookie();
			const callback = await answerOnboardingApp(
				readLocation(started),
				HOME.admin,
				'accept',
				owner
			);
			const answered = await followToPlatform(callback, {}, owner);
			await hideIssuedTokens(started, callback);

			// The answer is a redirect to a page of its own, and keeps the leg's cookie for it.
			const pageUrl = readLocation(answered);
			homePageUrl = pageUrl;
			expect(answered.status).toBe(303);
			expect(pageUrl.pathname).toMatch(/^\/connect\/setups\/[A-Za-z0-9_-]{43}$/);
			const [kept] = answered.headers.getSetCookie();
			expect(kept?.split('; ')[0]).toBe(legCookie?.split('; ')[0]);
			expect(kept).toContain('Max-Age=3600');
			platform.logGuard.addCanary(pageUrl.pathname.split('/').at(-1) ?? '');

			// While the setup stands at the assignments, its page shows the steps as they run, and
			// refreshes itself.
			const running = await waitForValue(
				async () => {
					const page = await owner.visit(pageUrl);
					return page.html.includes(makeStepLine('fr', 'assignment', 'running')) ? page : null;
				},
				'the page to show the assignments running',
				{ timeoutMs: 120_000 }
			);
			expect(running.status).toBe(200);
			expect(running.html).toContain('<meta http-equiv="refresh" content="3">');
			expect(running.html).toContain(makePageText('fr', fr.setup.progress.title));
			for (const step of ['application', 'grant'] as const) {
				expect(running.html).toContain(makeStepLine('fr', step, 'done'));
			}
			for (const step of ['requirement', 'cleanup'] as const) {
				expect(running.html).toContain(makeStepLine('fr', step, 'waiting'));
			}
			// The tenant holds the onboarding app still, and no requirement yet: nobody is locked out
			// while the accounts are assigned.
			const meanwhile = await microsoft.control.listApplications(HOME.id);
			expect(meanwhile.map(({ appId }) => appId)).toContain(microsoft.onboardingApp?.clientId);
			expect(meanwhile.find(({ appId }) => appId === microsoft.clientId)?.assignmentRequired).toBe(
				false
			);

			// A partner tenant's session runs in the same process meanwhile, with a token of its own: it
			// ends in its own tenant, which holds what its own admin's session made, and the home tenant's
			// session still stands at its assignments.
			const partnerUrl = await askUrl('partner');
			const partnerBrowser = new Browser();
			const partnerStarted = await partnerBrowser.visit(`${partnerUrl}/setup`);
			const partnerCallback = await answerOnboardingApp(
				readLocation(partnerStarted),
				PARTNER.admin,
				'accept',
				partnerBrowser
			);
			const partnerAnswered = await followToPlatform(partnerCallback, {}, partnerBrowser);
			await hideIssuedTokens(partnerStarted, partnerCallback);
			const partnerPage = await followSetupPage(partnerAnswered, partnerBrowser);
			expect(partnerPage.html).toContain(makePageText('fr', fr.setup.done));
			// No entry of the allowlist names the partner, so its session invited and assigned nobody, and
			// required assignment: the page says that nobody gets in, and keeps the steps that the people
			// added later take, with the script. It does not say that it invited or assigned: it says that
			// nobody was there, and the record of the setup keeps both steps done.
			for (const step of ['invitation', 'assignment'] as const) {
				expect(partnerPage.html).toContain(makeStepLine('fr', step, 'nobody'));
				expect(partnerPage.html).not.toContain(makeStepLine('fr', step, 'done'));
			}
			for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
				expect(partnerPage.html).toContain(makeStepLine('fr', step, 'done'));
			}
			expect((await readTenants()).partners.find(({ id }) => id === PARTNER.id)?.setup).toBe(
				'done'
			);
			expect(partnerPage.html).toContain(makePageText('fr', fr.setup.progress.nobody.partner));
			for (const step of [fr.inviteStep, fr.assignGuestsStep]) {
				expect(partnerPage.html).toContain(makePageText('fr', step));
			}
			expect(partnerPage.html).not.toContain(makePageText('fr', fr.requireAssignmentStep));
			expect(partnerPage.html).not.toContain(makePageText('fr', fr.leftIntro));
			expect(partnerPage.html).toContain(makePageText('fr', fr.script(microsoft.clientId)));
			const partnerHeld = await microsoft.control.listApplications(PARTNER.id);
			const partnerApp = partnerHeld.find(({ appId }) => appId === microsoft.clientId);
			expect(partnerHeld.map(({ appId }) => appId)).not.toContain(
				microsoft.onboardingApp?.clientId
			);
			expect(partnerApp?.grants).toHaveLength(1);
			expect(partnerApp?.assignedAccountIds).toEqual([]);
			expect(partnerApp?.assignmentRequired).toBe(true);
			expect((await owner.visit(pageUrl)).html).toContain(
				makeStepLine('fr', 'assignment', 'running')
			);

			// The page tells nothing to any other browser, with the address, a wrong key, or no key, nor
			// to an address that matches no setup: the same page for each.
			const elsewhere = await new Browser().visit(pageUrl);
			const wrongKey = await new Browser().visit(pageUrl, {
				cookie: `${legCookie?.split('=')[0] ?? ''}=${'A'.repeat(43)}`
			});
			const unknown = await new Browser().visit(
				`${platform.publicUrl}/connect/setups/${'B'.repeat(43)}`
			);
			expect(elsewhere.status).toBe(404);
			expect(elsewhere.html).toContain(makePageText('fr', fr.setup.progress.elsewhereTitle));
			expect(elsewhere.html).not.toContain(HOME.name);
			expect(wrongKey.html).toBe(elsewhere.html);
			expect(unknown.html).toBe(elsewhere.html);

			await microsoft.control.releaseSetupCalls();
			const page = await followSetupPage(answered, owner);

			// The steps are done but the assignment of two people, whom the page names, with the
			// address that their entry gives and why.
			expect(page.html).not.toContain('http-equiv="refresh"');
			for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
				expect(page.html).toContain(makeStepLine('fr', step, 'done'));
			}
			expect(page.html).toContain(makeStepLine('fr', 'assignment', 'left'));
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(3, PEOPLE.length)));
			expect(page.html).toContain(makePersonLine('fr', CAROL, 'no account'));
			expect(page.html).toContain(makePersonLine('fr', DAVE, 'several accounts'));
			expect(page.html).not.toContain(ALICE);
			expect(page.html).toContain(makePageText('fr', fr.setup.incomplete.assignment));
			expect(page.html).toContain(makePageText('fr', fr.assignStep));
			expect(page.html).not.toContain(makePageText('fr', fr.requireAssignmentStep));
			// Microsoft no longer lets every account in, so the page does not say it does.
			expect(page.html).not.toContain(makePageText('fr', fr.leftIntro));
			expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.nobody.home));

			// What the tenant holds: the app with its six permissions for everyone, the accounts of
			// the allowlist assigned and no other, assignment required, and nothing of the onboarding
			// app.
			const held = await microsoft.control.listApplications(HOME.id);
			const bridgeApp = held.find(({ appId }) => appId === microsoft.clientId);
			expect(held.map(({ appId }) => appId)).not.toContain(microsoft.onboardingApp?.clientId);
			expect(bridgeApp?.assignmentRequired).toBe(true);
			expect([...(bridgeApp?.assignedAccountIds ?? [])].sort()).toEqual(
				[ALICE, BOB, FRANK].map((address) => accountIds[address] ?? '').sort()
			);
			expect(
				bridgeApp?.grants
					.find(({ consentType }) => consentType === 'AllPrincipals')
					?.scope.split(' ')
					.sort()
			).toEqual([...SIGN_IN_SCOPES].sort());
			// Microsoft lets the accounts assigned sign in to the bridge, and refuses the others.
			expect(await signInToBridge(ALICE)).toBe('signed in');
			expect(await signInToBridge(FRANK)).toBe('signed in');
			expect(await signInToBridge(ERIN)).toBe('not assigned');
			expect(await signInToBridge(HOME.admin)).toBe('not assigned');

			// The tenant is incomplete, since two people are left, and the trace says where.
			expect((await readTenants()).home?.setup).toBe('incomplete');
			const recorded = (await waitForRecord('tenant.setup', 2)).find(({ targets }) =>
				targets.some(({ kind, id }) => kind === 'tenant' && id === HOME.id)
			);
			expect(recorded).toMatchObject({
				outcome: 'failed',
				step: 'assignment',
				reason: 'people left',
				targets: expect.arrayContaining([expect.objectContaining({ kind: 'tenant', id: HOME.id })])
			});
			// The platform keeps no token, and no address in its log: the dump of its database holds
			// no token of the session.
			const dump = await platform.dumpDatabase();
			for (const token of await microsoft.control.listIssuedTokens()) {
				expect(dump).not.toContain(token);
			}
		},
		RESTART_TIMEOUT_MS
	);

	it('words the page that follows a session in the seven languages, for the browser of the session', async () => {
		if (homePageUrl === null) throw new Error('The home tenant’s session did not run');
		for (const language of LANGUAGES) {
			const text = CATALOGUES[language].connection;
			const page = await homeOwner.visit(homePageUrl, { 'accept-language': language });
			expect(page.html).toContain(`<html lang="${language}">`);
			expect(page.html).toContain(makeStepLine(language, 'cleanup', 'done'));
			expect(page.html).toContain(makePageText(language, text.setup.incomplete.assignment));
			expect(page.html).toContain(
				makePageText(language, text.setup.progress.peopleReasons['no account'])
			);
		}
	});

	it(
		'assigns nobody where the allowlist names no tenant yet, as at an organization’s first connection, requires assignment all the same, and says who can sign in to the app until then',
		async () => {
			const url = await askUrl('home', thirdBridgeId);
			const owner = new Browser();

			const started = await owner.visit(`${url}/setup`);
			const callback = await answerOnboardingApp(
				readLocation(started),
				EMPTY_HOME.admin,
				'accept',
				owner
			);
			const answered = await followToPlatform(callback, {}, owner);
			await hideIssuedTokens(started, callback);
			const page = await followSetupPage(answered, owner);

			for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
				expect(page.html).toContain(makeStepLine('fr', step, 'done'));
			}
			// Nobody was there to assign: the page says so, where the record of the setup says it done.
			expect(page.html).toContain(makeStepLine('fr', 'assignment', 'nobody'));
			expect(page.html).not.toContain(makeStepLine('fr', 'assignment', 'done'));
			expect(page.html).toContain(makePageText('fr', fr.setup.done));
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.nobody.home));
			expect(page.html).toContain(makePageText('fr', fr.assignStep));
			expect(page.html).not.toContain(makePageText('fr', fr.requireAssignmentStep));
			expect(page.html).not.toContain(makePageText('fr', fr.leftIntro));
			expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.assigned(0, 0)));
			const app = (await microsoft.control.listApplications(EMPTY_HOME.id)).find(
				({ appId }) => appId === microsoft.clientId
			);
			expect(app?.assignmentRequired).toBe(true);
			expect(app?.assignedAccountIds).toEqual([]);
			expect(app?.grants).toHaveLength(1);
			expect((await readTenants(thirdBridgeId)).home?.setup).toBe('done');
			// In each language.
			for (const language of LANGUAGES) {
				const localized = await owner.visit(readLocation(answered), {
					'accept-language': language
				});
				expect(localized.html).toContain(
					makePageText(language, CATALOGUES[language].connection.setup.progress.nobody.home)
				);
				expect(localized.html, language).toContain(makeStepLine(language, 'assignment', 'nobody'));
				expect(localized.html, language).toContain(makeStepLine(language, 'requirement', 'done'));
			}
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'makes nothing again in a tenant that a first session already set up, where a second organization’s home tenant session finds the app, its grant, the assignments and the requirement done',
		async () => {
			const before = (await microsoft.control.listApplications(HOME.id)).find(
				({ appId }) => appId === microsoft.clientId
			);
			const url = await askUrl('home', secondBridgeId);
			const owner = new Browser();

			const started = await owner.visit(`${url}/setup`);
			const callback = await answerOnboardingApp(
				readLocation(started),
				HOME.admin,
				'accept',
				owner
			);
			const answered = await followToPlatform(callback, {}, owner);
			await hideIssuedTokens(started, callback);
			const page = await followSetupPage(answered, owner);

			// The steps are as done as the first session left them, the same people left, and the same
			// accounts assigned.
			for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
				expect(page.html).toContain(makeStepLine('fr', step, 'done'));
			}
			expect(page.html).toContain(makeStepLine('fr', 'assignment', 'left'));
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(3, PEOPLE.length)));
			const after = (await microsoft.control.listApplications(HOME.id)).find(
				({ appId }) => appId === microsoft.clientId
			);
			expect(before).toBeDefined();
			expect(after).toEqual(before);
			expect(after?.assignedAccountIds).toHaveLength(3);
			const held = (await microsoft.control.listApplications(HOME.id)).map(({ appId }) => appId);
			expect(held).not.toContain(microsoft.onboardingApp?.clientId);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'leaves a setup that the platform’s stop interrupted incomplete, with the steps it did, and says so on its page',
		async () => {
			const url = await askUrl('partner');
			const owner = new Browser();
			await microsoft.control.holdSetupCall('grant');
			const started = await owner.visit(`${url}/setup`);
			const callback = await answerOnboardingApp(
				readLocation(started),
				SECOND_PARTNER.admin,
				'accept',
				owner
			);
			const answered = await followToPlatform(callback, {}, owner);
			await hideIssuedTokens(started, callback);
			const pageUrl = readLocation(answered);
			platform.logGuard.addCanary(pageUrl.pathname.split('/').at(-1) ?? '');
			await waitForValue(
				async () => {
					const page = await owner.visit(pageUrl);
					return page.html.includes(makeStepLine('fr', 'grant', 'running')) ? page : null;
				},
				'the page to show the grant running',
				{ timeoutMs: 120_000 }
			);

			// The platform stops while Microsoft does not answer the grant, and starts again.
			await platform.restart();
			await microsoft.control.releaseSetupCalls();

			const page = await owner.visit(pageUrl);
			expect(page.status).toBe(200);
			expect(page.html).not.toContain('http-equiv="refresh"');
			expect(page.html).toContain(makeStepLine('fr', 'application', 'done'));
			expect(page.html).toContain(makeStepLine('fr', 'grant', 'left'));
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.interrupted));
			const partner = (await readTenants()).partners.find(({ id }) => id === SECOND_PARTNER.id);
			expect(partner?.setup).toBe('incomplete');
			// The first partner's setup ended before the stop, and stays done.
			expect((await readTenants()).partners.find(({ id }) => id === PARTNER.id)?.setup).toBe(
				'done'
			);
			const records = (await readRecords()).filter(({ action }) => action === 'tenant.setup');
			expect(records.at(-1)).toMatchObject({
				outcome: 'failed',
				step: 'grant',
				reason: 'platform stopped',
				targets: expect.arrayContaining([
					expect.objectContaining({ kind: 'tenant', id: SECOND_PARTNER.id })
				])
			});
		},
		RESTART_TIMEOUT_MS
	);
});
