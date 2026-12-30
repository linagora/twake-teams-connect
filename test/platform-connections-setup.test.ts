import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { hashToken, makeRandomToken } from '../src/infra/crypto.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import {
	GRANT_SCOPE,
	INVITE_SCOPE,
	listSessionScopes,
	SESSION_SCOPES
} from '../src/platform/connections/setup-microsoft.js';
import { SIGN_IN_SCOPES } from '../src/product/port.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, makeSubmissionUrl, readForm, type Page } from './harness/browser.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';
import {
	answerConsent,
	answerOnboardingApp,
	followSetupPage,
	followToPlatform,
	signInAs,
	startConsent,
	visitAsTenantAdmin as visit
} from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { LANGUAGES } from './harness/languages.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	makePlatformBridge,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { makePageText } from './harness/page-text.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { saveAttemptWithoutBrowserKey } from './harness/postgres.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { makeTestTeams, toTenantSetting } from './harness/teams.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-connection-setup';
const RESTART_TIMEOUT_MS = 180_000;
const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';
// More answers of 400 than the platform's wait for a new app asks for: every two seconds for twenty.
const LASTING_REFUSAL = 20;

const teams = makeTestTeams([]);

function makeTenant(name: string, domain: string) {
	return {
		id: randomUUID(),
		name,
		verifiedDomains: [domain],
		admin: `admin@${domain}`,
		member: `member@${domain}`
	};
}

// Tenants of Microsoft, each with a tenant admin and a member who administers nothing, and what
// each tenant admin does at the connection URL.
const HARBOR = makeTenant('Harbor Freight', 'harbor.test'); // accepts the onboarding app
const ORCHARD = makeTenant('Orchard Supply', 'orchard.test'); // declines it, and consents by hand
const QUARRY = makeTenant('Quarry Works', 'quarry.test'); // Microsoft refuses the grant
const KILN = makeTenant('Kiln Group', 'kiln.test'); // Microsoft refuses the deletion of the onboarding app
const FORGE = makeTenant('Forge Metals', 'forge.test'); // Graph does not see the new app at first
const ANVIL = makeTenant('Anvil Supply', 'anvil.test'); // Graph does not see it for as long as the platform waits
const LATHE = makeTenant('Lathe Tools', 'lathe.test'); // Microsoft refuses the LINAGORA app's creation
const DUNE = makeTenant('Dune Outfitters', 'dune.test'); // consents to nothing
const GLACIER = makeTenant('Glacier Peak', 'glacier.test'); // goes through every leg, by hand

interface AskedConnection {
	readonly id: string;
	readonly url: string;
}

// A cookie that a response sets, as the browser reads it: its name, its value and its attributes.
interface SetCookie {
	readonly name: string;
	readonly value: string;
	readonly attributes: readonly string[];
}

function readSetCookies(page: Page): SetCookie[] {
	return page.headers.getSetCookie().map((line) => {
		const [pair = '', ...attributes] = line.split('; ');
		const separator = pair.indexOf('=');
		return { name: pair.slice(0, separator), value: pair.slice(separator + 1), attributes };
	});
}

// What the platform sets for a leg: its lifetime, under the pages and callbacks of a connection, for
// that browser alone and for Microsoft's top-level GET navigations back, and no more once answered.
const LEG_COOKIE_ATTRIBUTES = ['Max-Age=1800', 'Path=/connect', 'HttpOnly', 'SameSite=Lax'];
const CLEARING_ATTRIBUTES = ['Max-Age=0', 'Path=/connect', 'HttpOnly', 'SameSite=Lax'];

function expectLocation(page: Page): URL {
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
}

interface ViewedTenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomains: readonly string[];
	readonly setup: string;
}

describe('the platform sets a tenant up in its tenant admin’s session', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;
	// The account of each tenant's member, by the tenant's id.
	const memberIds = new Map<string, string>();

	const askUrl = async (): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${bridge.id}/connections`, {
			role: 'partner'
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as AskedConnection;
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	const readRecords = async (): Promise<TracedRecord[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
		return (page.body as { records: TracedRecord[] }).records.reverse();
	};
	const readPartner = async (tenantId: string): Promise<ViewedTenant | null> => {
		const tenants = (await platform.callApi('GET', `/bridges/${bridge.id}`)).body as {
			tenants: { partners: ViewedTenant[] };
		};
		return tenants.tenants.partners.find(({ id }) => id === tenantId) ?? null;
	};
	const readSetup = async (tenantId: string): Promise<string | null> =>
		(await readPartner(tenantId))?.setup ?? null;
	// The platform answers a tenant admin once their tenant is saved, and the bridge runs with it a
	// moment later, which the trace tells by the use's record: the next test starts after.
	const waitForConnectedUses = (count: number): Promise<TracedRecord[]> =>
		waitForValue(
			async () => {
				const uses = (await readRecords()).filter(
					({ action, outcome }) => action === 'connection.use' && outcome === 'done'
				);
				return uses.length >= count ? uses : null;
			},
			'the bridge to run with the tenant',
			{ timeoutMs: RESTART_TIMEOUT_MS }
		);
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
	// The onboarding app's page, where a tenant admin signs in and accepts or declines its consent.
	const goThroughOnboarding = async (
		connectionUrl: string,
		account: string,
		answer: 'accept' | 'decline' = 'accept'
	): Promise<{
		readonly authorize: URL;
		readonly callback: Page;
		readonly answered: Page;
		readonly page: Page;
	}> => {
		const started = await visit(`${connectionUrl}/setup`);
		if (started.location === null) throw new Error(`The setup went nowhere: ${started.status}`);
		const callback = await answerOnboardingApp(started.location, account, answer);
		const answered = await followToPlatform(callback);
		await hideIssuedTokens(started, callback);
		// The platform's answer to the sign-in is a redirect to the page that follows the setup, which
		// is read until the setup ends.
		const page = await followSetupPage(answered);
		return { authorize: started.location, callback, answered, page };
	};
	// The sign-in of an internal user to the bridge's own app, at Microsoft's page.
	const makeBridgeSignInUrl = (tenantId: string): URL => {
		const url = new URL(`/${tenantId}/oauth2/v2.0/authorize`, microsoft.authorityUrl);
		url.search = new URLSearchParams({
			client_id: microsoft.clientId,
			response_type: 'code',
			redirect_uri: `${microsoft.authorityUrl}/signin/callback`,
			scope: SIGN_IN_SCOPES.join(' '),
			state: 'link',
			code_challenge: 'challenge',
			code_challenge_method: 'S256'
		}).toString();
		return url;
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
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
		for (const tenant of [HARBOR, ORCHARD, QUARRY, KILN, FORGE, ANVIL, LATHE, DUNE, GLACIER]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
			memberIds.set(tenant.id, await microsoft.control.addUser(tenant.id, tenant.member, 'Member'));
		}
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: { home: toTenantSetting(teams.home) }
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridge = makePlatformBridge(platform, synapse, (created.body as { id: string }).id);
		hideRegistrationTokens(platform, workplace, bridge.id);
		await signAgreement(platform, bridge.id);
	}, 300_000);

	afterEach(async () => {
		// What is left of a scripted refusal is not met by the next test.
		await microsoft.control.clearFaults();
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('lists the onboarding app’s permissions and the six of the LINAGORA app, and names the roles, in each language, before the tenant admin goes to Microsoft', async () => {
		const url = await askUrl();

		for (const language of LANGUAGES) {
			const page = await visit(url, { 'accept-language': language });
			const text = CATALOGUES[language].connection;

			expect(page.status, language).toBe(200);
			// The connection is a partner tenant's, whose session also invites guest accounts.
			for (const scope of listSessionScopes('partner')) {
				expect(page.html, `${language} ${scope}`).toContain(
					`<code>${scope}</code> ${makePageText(language, text.setup.onboardingPermissions[scope])}`
				);
			}
			for (const scope of SIGN_IN_SCOPES) {
				expect(page.html, `${language} ${scope}`).toContain(
					`<code>${scope}</code> ${makePageText(language, text.permissions[scope])}`
				);
			}
			expect(page.html, language).toContain(makePageText(language, text.setup.roles));
			expect(page.html, language).toContain('Cloud Application Administrator');
			// Each role by the name Microsoft's centers show, the first of them within the second's.
			expect(
				page.html.split('Application Administrator').length - 1,
				language
			).toBeGreaterThanOrEqual(2);
			// The session starts from the page's form, which holds the boxes of the optional permissions, and the
			// way by hand stays a link.
			expect(page.html, language).toContain(
				`<form method="get" action="${new URL(url).pathname}/setup">`
			);
			expect(page.html, language).toContain(`href="${new URL(url).pathname}/consent"`);
		}
	});

	it(
		'sets a tenant up with one consent page of Microsoft’s, the onboarding app’s, and leaves in it the LINAGORA app with its six permissions for every account and nothing of the onboarding app',
		async () => {
			const url = await askUrl();

			const { authorize, page } = await goThroughOnboarding(url, HARBOR.admin);

			const asked = authorize.searchParams.get('scope')?.split(' ');
			expect(authorize.pathname).toBe('/organizations/oauth2/v2.0/authorize');
			expect(authorize.searchParams.get('client_id')).toBe(microsoft.onboardingApp?.clientId);
			expect(authorize.searchParams.get('redirect_uri')).toBe(
				makeSignInRedirectUri(platform.publicUrl)
			);
			// A partner tenant's session also asks for the right to invite guest accounts, and for none
			// over teams.
			expect(asked).toEqual([...SESSION_SCOPES, GRANT_SCOPE, INVITE_SCOPE]);
			expect(asked).not.toContain('offline_access');
			expect(page.status).toBe(200);
			expect(page.html).toContain(makePageText('fr', CATALOGUES.fr.connection.setup.done));
			// No entry of the allowlist names this partner tenant: its session invited and assigned
			// nobody, and required assignment, so the page says what comes next, the update URL that the
			// organization sends, then the steps by hand that the people added later take without one, with
			// the script that does them.
			const { requireAssignmentStep, inviteStep, assignGuestsStep, leftIntro, script, setup } =
				CATALOGUES.fr.connection;
			expect(page.html).toContain(makePageText('fr', setup.progress.nobody.partner));
			for (const step of [inviteStep, assignGuestsStep]) {
				expect(page.html).toContain(makePageText('fr', step));
			}
			expect(page.html).not.toContain(makePageText('fr', requireAssignmentStep));
			expect(page.html).not.toContain(makePageText('fr', leftIntro));
			expect(page.html).toContain(makePageText('fr', script(microsoft.clientId)));
			const held = await microsoft.control.listApplications(HARBOR.id);
			const bridgeApp = held.find(({ appId }) => appId === microsoft.clientId);
			expect(bridgeApp?.assignmentRequired).toBe(true);
			expect(bridgeApp?.grants).toHaveLength(1);
			expect(bridgeApp?.grants[0]).toMatchObject({
				consentType: 'AllPrincipals',
				principalId: null,
				resource: GRAPH_APP_ID
			});
			expect(bridgeApp?.grants[0]?.scope.split(' ').sort()).toEqual([...SIGN_IN_SCOPES].sort());
			expect(held.map(({ appId }) => appId)).not.toContain(microsoft.onboardingApp?.clientId);
			expect(await microsoft.control.hasConsented(HARBOR.id)).toBe(true);
			await waitForConnectedUses(1);
			// The tenant's name and domains are the organization's, as a connection by hand reads them.
			expect(await readPartner(HARBOR.id)).toEqual({
				id: HARBOR.id,
				name: HARBOR.name,
				emailDomains: HARBOR.verifiedDomains,
				setup: 'done',
				// The session read the grant, which holds the six and none of the optional permissions.
				optionalConsents: []
			});
			const records = await readRecords();
			expect(records.filter(({ action }) => action === 'tenant.setup')).toEqual([
				expect.objectContaining({
					outcome: 'done',
					step: null,
					targets: expect.arrayContaining([
						expect.objectContaining({ kind: 'tenant', id: HARBOR.id })
					])
				})
			]);
			// The session assigned nobody and required assignment, so an internal user of the tenant is
			// refused until the tenant admin assigns their account. Once it is, they link there with no
			// consent page, and one of a tenant that consented to nothing meets Microsoft's request for an
			// administrator's approval.
			const signInUrl = makeBridgeSignInUrl(HARBOR.id);
			const linked = await visit(signInUrl);
			const unassigned = await visit(
				makeSubmissionUrl(readForm(linked.html, signInUrl), { login: HARBOR.member })
			);
			expect(unassigned.location?.searchParams.has('code')).toBeFalsy();
			expect(unassigned.html).toContain('not assigned');
			await microsoft.control.assignByHand(
				HARBOR.id,
				microsoft.clientId,
				memberIds.get(HARBOR.id) ?? ''
			);
			const assignedLink = await visit(signInUrl);
			const signedIn = await visit(
				makeSubmissionUrl(readForm(assignedLink.html, signInUrl), { login: HARBOR.member })
			);
			const refused = await visit(makeBridgeSignInUrl(DUNE.id));
			expect(linked.status).toBe(200);
			expect(signedIn.location?.searchParams.has('code')).toBe(true);
			expect(refused.status).toBe(400);
			expect(refused.html).toContain('needs admin approval');
			// No token of the session is kept: the platform's database holds none.
			const dump = await platform.dumpDatabase();
			for (const token of await microsoft.control.listIssuedTokens()) {
				expect(dump).not.toContain(token);
			}
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'says that the onboarding app did not get the consent, to an account that may not give it and to a tenant admin who declines, then goes on with the consent to the LINAGORA app, and records the tenant as set up by hand',
		async () => {
			const url = await askUrl();

			// The two ways back from Microsoft without the consent, each with its own error. The URL still
			// works after the first.
			const unapproved = await goThroughOnboarding(url, ORCHARD.member, 'decline');
			const declined = await goThroughOnboarding(url, ORCHARD.admin, 'decline');

			expect(
				[unapproved, declined].map(({ callback }) => callback.location?.searchParams.get('error'))
			).toEqual(['access_denied', 'consent_required']);
			const { failures, setup } = CATALOGUES.fr.connection;
			for (const { page } of [unapproved, declined]) {
				expect(page.status).toBe(200);
				expect(page.html).toContain(makePageText('fr', failures['consent refused'].title));
				expect(page.html).toContain(makePageText('fr', `${setup.missingRole} ${setup.roles}`));
			}
			expect(
				platform
					.findLogLines('connection onboarding app declined')
					.map((line) => line['microsoftError'])
			).toEqual(['access_denied', 'consent_required']);
			const { page } = declined;
			const consentUrl = /href="([^"]*adminconsent[^"]*)"/.exec(page.html)?.[1];
			if (consentUrl === undefined) throw new Error(`No way to the consent in: ${page.html}`);
			const consentPage = new URL(consentUrl.replaceAll('&amp;', '&'));
			const form = readForm((await visit(consentPage)).html, consentPage);
			const consented = await visit(
				makeSubmissionUrl(form, { login: ORCHARD.admin, decision: 'accept' })
			);
			const signIn = await followToPlatform(consented);
			const connected = await followToPlatform(await signInAs(signIn, ORCHARD.admin));
			await hideIssuedTokens(consented, signIn);

			expect(connected.status).toBe(200);
			expect(connected.html).not.toContain(makePageText('fr', CATALOGUES.fr.connection.setup.done));
			expect(await microsoft.control.hasConsented(ORCHARD.id)).toBe(true);
			const held = await microsoft.control.listApplications(ORCHARD.id);
			expect(held.map(({ appId }) => appId)).not.toContain(microsoft.onboardingApp?.clientId);
			await waitForConnectedUses(2);
			expect(await readPartner(ORCHARD.id)).toEqual({
				id: ORCHARD.id,
				name: ORCHARD.name,
				emailDomains: ORCHARD.verifiedDomains,
				setup: 'byHand'
			});
			const records = await readRecords();
			expect(records).toContainEqual(
				expect.objectContaining({
					action: 'connection.use',
					outcome: 'failed',
					step: 'onboarding',
					reason: 'consent refused'
				})
			);
			expect(records.filter(({ action }) => action === 'tenant.setup')).toHaveLength(1);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'leaves the tenant incomplete, and none of the onboarding app in it, when Microsoft refuses the grant',
		async () => {
			const url = await askUrl();
			await microsoft.control.scriptSetupFault('grant', 403);

			const { page } = await goThroughOnboarding(url, QUARRY.admin);

			expect(page.status).toBe(200);
			expect(page.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.setup.incomplete.grant)
			);
			const held = await microsoft.control.listApplications(QUARRY.id);
			expect(held.map(({ appId }) => appId)).not.toContain(microsoft.onboardingApp?.clientId);
			expect(held.find(({ appId }) => appId === microsoft.clientId)?.grants).toEqual([]);
			await waitForConnectedUses(3);
			expect(await readSetup(QUARRY.id)).toBe('incomplete');
			expect(await readRecords()).toContainEqual(
				expect.objectContaining({
					action: 'tenant.setup',
					outcome: 'failed',
					step: 'grant',
					reason: 'refused'
				})
			);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'leaves the tenant incomplete at the application, and none of the onboarding app in it, when Microsoft refuses the LINAGORA app’s creation',
		async () => {
			const url = await askUrl();
			await microsoft.control.scriptSetupFault('addApplication', 403);

			const { page } = await goThroughOnboarding(url, LATHE.admin);

			expect(page.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.setup.incomplete.application)
			);
			const held = (await microsoft.control.listApplications(LATHE.id)).map(({ appId }) => appId);
			expect(held).not.toContain(microsoft.clientId);
			expect(held).not.toContain(microsoft.onboardingApp?.clientId);
			await waitForConnectedUses(4);
			expect(await readSetup(LATHE.id)).toBe('incomplete');
			expect(await readRecords()).toContainEqual(
				expect.objectContaining({
					action: 'tenant.setup',
					outcome: 'failed',
					step: 'application',
					reason: 'refused'
				})
			);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'leaves the tenant incomplete at the cleanup when Microsoft refuses the deletion of the onboarding app, which the page tells the tenant admin to delete',
		async () => {
			const url = await askUrl();
			await microsoft.control.scriptSetupFault('removeApplication', 403);

			const { page } = await goThroughOnboarding(url, KILN.admin);

			expect(page.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.setup.incomplete.cleanup)
			);
			const held = await microsoft.control.listApplications(KILN.id);
			expect(held.map(({ appId }) => appId)).toContain(microsoft.onboardingApp?.clientId);
			await waitForConnectedUses(5);
			expect(await readSetup(KILN.id)).toBe('incomplete');
			expect(await readRecords()).toContainEqual(
				expect.objectContaining({ action: 'tenant.setup', outcome: 'failed', step: 'cleanup' })
			);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'waits for Graph to see the LINAGORA app that it has just added, and sets the tenant up once a grant that met a 400 at first goes through',
		async () => {
			const url = await askUrl();
			await microsoft.control.scriptSetupFault('grant', 400);

			const startedAt = Date.now();
			const { page } = await goThroughOnboarding(url, FORGE.admin);

			expect(page.html).toContain(makePageText('fr', CATALOGUES.fr.connection.setup.done));
			// One wait of two seconds.
			expect(Date.now() - startedAt).toBeGreaterThanOrEqual(1_900);
			await waitForConnectedUses(6);
			expect(await readSetup(FORGE.id)).toBe('done');
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'leaves the tenant incomplete at the grant, and none of the onboarding app in it, when Graph goes on answering 400 for as long as the platform waits',
		async () => {
			const url = await askUrl();
			for (let answered = 0; answered < LASTING_REFUSAL; answered += 1) {
				await microsoft.control.scriptSetupFault('grant', 400);
			}

			const { page } = await goThroughOnboarding(url, ANVIL.admin);

			expect(page.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.setup.incomplete.grant)
			);
			const held = await microsoft.control.listApplications(ANVIL.id);
			expect(held.map(({ appId }) => appId)).not.toContain(microsoft.onboardingApp?.clientId);
			await waitForConnectedUses(7);
			expect(await readSetup(ANVIL.id)).toBe('incomplete');
			expect(await readRecords()).toContainEqual(
				expect.objectContaining({ action: 'tenant.setup', outcome: 'failed', step: 'grant' })
			);
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'ties each leg to the browser that started it, with a cookie of its own that the leg’s answer takes off',
		async () => {
			const url = await askUrl();
			const browser = new Browser();

			// The onboarding app's leg, which the tenant admin declines.
			const started = await browser.visit(`${url}/setup`);
			const [onboardingLeg] = readSetCookies(started);
			if (onboardingLeg === undefined) throw new Error('The setup set no cookie');
			platform.logGuard.addCanary(onboardingLeg.value);
			// The platform keeps the hash of the cookie's value, as it keeps its state's.
			const dump = await platform.dumpDatabase();
			expect(dump).not.toContain(onboardingLeg.value);
			expect(dump).toContain(hashToken(onboardingLeg.value));
			const declinedAt = await answerOnboardingApp(
				expectLocation(started),
				GLACIER.admin,
				'decline',
				browser
			);
			const declined = await followToPlatform(declinedAt, {}, browser);

			// The way by hand: the decline sets the cookie of the consent's leg, and takes off the first.
			const declinedCookies = readSetCookies(declined);
			const consentLeg = declinedCookies.find(({ name }) => name !== onboardingLeg.name);
			if (consentLeg === undefined) throw new Error('The decline set no cookie');
			platform.logGuard.addCanary(consentLeg.value);
			expect(declinedCookies).toHaveLength(2);
			expect(declinedCookies).toContainEqual({
				name: onboardingLeg.name,
				value: '',
				attributes: CLEARING_ATTRIBUTES
			});
			const consentUrl = /href="([^"]*adminconsent[^"]*)"/.exec(declined.html)?.[1];
			if (consentUrl === undefined) throw new Error(`No way to the consent in: ${declined.html}`);
			const consentPage = new URL(consentUrl.replaceAll('&amp;', '&'));
			const form = readForm((await browser.visit(consentPage)).html, consentPage);
			const consented = await browser.visit(
				makeSubmissionUrl(form, { login: GLACIER.admin, decision: 'accept' })
			);

			// The consent's answer sends the browser to the sign-in, whose leg has its cookie.
			const signInStart = await followToPlatform(consented, {}, browser);
			const signInCookies = readSetCookies(signInStart);
			const signInLeg = signInCookies.find(({ name }) => name !== consentLeg.name);
			if (signInLeg === undefined) throw new Error('The consent set no cookie');
			platform.logGuard.addCanary(signInLeg.value);
			expect(signInCookies).toHaveLength(2);
			expect(signInCookies).toContainEqual({
				name: consentLeg.name,
				value: '',
				attributes: CLEARING_ATTRIBUTES
			});
			const connected = await followToPlatform(
				await signInAs(signInStart, GLACIER.admin, null, browser),
				{},
				browser
			);
			await hideIssuedTokens(started, declinedAt, consented);

			expect(connected.status).toBe(200);
			expect(readSetCookies(connected)).toEqual([
				{ name: signInLeg.name, value: '', attributes: CLEARING_ATTRIBUTES }
			]);
			const legs = [onboardingLeg, consentLeg, signInLeg];
			for (const leg of legs) {
				expect(leg.name).toMatch(/^connect-[A-Za-z0-9_-]{16}$/);
				expect(leg.value).toMatch(/^[A-Za-z0-9_-]{43}$/);
				expect(leg.attributes).toEqual(LEG_COOKIE_ATTRIBUTES);
			}
			expect(new Set(legs.map(({ name }) => name)).size).toBe(3);
			expect(new Set(legs.map(({ value }) => value)).size).toBe(3);
			expect(browser.listCookies(new URL(platform.publicUrl).hostname)).toEqual([]);
			await waitForConnectedUses(8);
			expect(await readSetup(GLACIER.id)).toBe('byHand');
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'refuses the answer of another browser than the one that started the leg, in each language, as a use of the URL that failed, and leaves the URL pending and the leg to its own browser',
		async () => {
			const asked = (
				await platform.callApi('POST', `/bridges/${bridge.id}/connections`, {
					role: 'partner'
				})
			).body as AskedConnection;
			platform.logGuard.addCanary(new URL(asked.url).pathname.split('/').at(-1) ?? '');
			const owner = new Browser();
			let answer: Page | null = null;
			let legName = '';

			for (const language of LANGUAGES) {
				const started = await startConsent(asked.url, owner);
				legName = readSetCookies(started)[0]?.name ?? '';
				answer = await answerConsent(started, DUNE.admin, 'decline', owner);
				const refused = await followToPlatform(
					answer,
					{ 'accept-language': language },
					new Browser()
				);

				const text = CATALOGUES[language].connection.failures['other browser'];
				expect(refused.status).toBe(403);
				expect(refused.html).toContain(`<html lang="${language}">`);
				expect(refused.html).toContain(makePageText(language, text.title));
				expect(refused.html).toContain(makePageText(language, text.message));
			}
			if (answer === null) throw new Error('No answer was made');
			platform.logGuard.addCanary(expectLocation(answer).searchParams.get('state') ?? '');
			// A cookie of the leg's name with another value is no better than none.
			const wrongValue = await new Browser().visit(expectLocation(answer), {
				cookie: `${legName}=${'A'.repeat(43)}`
			});

			expect(wrongValue.status).toBe(403);
			const uses = (await readRecords()).filter(
				({ action, targets }) =>
					action === 'connection.use' &&
					targets.some(({ kind, id }) => kind === 'connection' && id === asked.id)
			);
			expect(uses).toEqual([
				expect.objectContaining({
					action: 'connection.use',
					outcome: 'failed',
					step: 'consent',
					reason: 'other browser'
				})
			]);
			const readListed = async (): Promise<{ reason: string } | null | undefined> =>
				(
					(await platform.callApi('GET', `/bridges/${bridge.id}/connections`)).body as {
						connections: { id: string; failure: { reason: string } | null }[];
					}
				).connections.find(({ id }) => id === asked.id)?.failure;
			expect(await readListed()).toMatchObject({ reason: 'other browser' });

			// The leg stayed for its own browser: its answer reaches the flow, which Microsoft's own
			// refusal ends, and the URL is pending still. The leg served once.
			const answered = await followToPlatform(answer, {}, owner);
			const replayed = await followToPlatform(answer, {}, owner);
			expect(answered.status).toBe(400);
			expect(answered.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.failures['consent refused'].title)
			);
			expect(replayed.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.failures['step expired'].title)
			);
			expect(await readListed()).toMatchObject({ reason: 'consent refused' });
		},
		RESTART_TIMEOUT_MS
	);

	it('keeps the legs of two connection URLs open in one browser apart', async () => {
		const [first, second] = [await askUrl(), await askUrl()];
		const browser = new Browser();
		const firstStart = await startConsent(first, browser);
		const secondStart = await startConsent(second, browser);

		const secondAnswer = await answerConsent(secondStart, DUNE.admin, 'decline', browser);
		const firstAnswer = await answerConsent(firstStart, DUNE.admin, 'decline', browser);
		const pages = [
			await followToPlatform(secondAnswer, {}, browser),
			await followToPlatform(firstAnswer, {}, browser)
		];

		// Each answer reached its leg, and Microsoft's refusal ended it: no answer was for another browser.
		for (const page of pages) {
			expect(page.status).toBe(400);
			expect(page.html).toContain(
				makePageText('fr', CATALOGUES.fr.connection.failures['consent refused'].title)
			);
		}
	});

	it('refuses a leg that a platform from before the cookie saved, as a step that expired, with no record', async () => {
		const asked = (
			await platform.callApi('POST', `/bridges/${bridge.id}/connections`, {
				role: 'partner'
			})
		).body as AskedConnection;
		platform.logGuard.addCanary(new URL(asked.url).pathname.split('/').at(-1) ?? '');
		const state = makeRandomToken();
		platform.logGuard.addCanary(state);
		await saveAttemptWithoutBrowserKey(platform.databaseUrl, {
			stateHash: hashToken(state),
			connectionId: asked.id,
			step: 'consent',
			expiresAt: new Date(Date.now() + 60_000)
		});

		const answer = await new Browser().visit(
			`${makeConsentRedirectUri(platform.publicUrl)}?${new URLSearchParams({
				admin_consent: 'True',
				tenant: DUNE.id,
				state
			}).toString()}`
		);

		expect(answer.status).toBe(400);
		expect(answer.html).toContain(
			makePageText('fr', CATALOGUES.fr.connection.failures['step expired'].title)
		);
		expect(
			(await readRecords()).filter(
				({ action, targets }) =>
					action === 'connection.use' &&
					targets.some(({ kind, id }) => kind === 'connection' && id === asked.id)
			)
		).toEqual([]);
	});
});

describe('a platform whose settings name the onboarding app in part', () => {
	let workplace: FakeWorkplace;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
	}, 120_000);

	afterAll(async () => {
		await workplace?.close();
	});

	// The platform names the setting and what is wrong with it, never its value.
	it('stops at startup, and names the settings that are missing or wrong', async () => {
		const certificate = makeTestCertificate();
		const another = makeTestCertificate();
		const refused: readonly {
			readonly settings: Readonly<Record<string, string>>;
			readonly key: string;
			readonly problem: string;
		}[] = [
			{
				settings: { ONBOARDING_MICROSOFT_CLIENT_ID: randomUUID() },
				key: 'ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE',
				problem: 'Required with the other settings of the onboarding app'
			},
			{
				settings: {
					ONBOARDING_MICROSOFT_CLIENT_ID: randomUUID(),
					ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem
				},
				key: 'ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY',
				problem: 'Required with the other settings of the onboarding app'
			},
			{
				settings: {
					ONBOARDING_MICROSOFT_CLIENT_ID: randomUUID(),
					ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
					ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: another.privateKeyPem
				},
				key: 'ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY',
				problem: 'Not the certificate’s private key'
			}
		];

		for (const { settings, key, problem } of refused) {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, { settings })
			).rejects.toThrow(new RegExp(`"key":"${key}","problem":"${problem}"`));
		}
	}, 300_000);
});
