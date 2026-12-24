import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { escapeHtml } from '../src/infra/html.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { GRANT_SCOPE, SESSION_SCOPES } from '../src/platform/connections/setup-microsoft.js';
import { SIGN_IN_SCOPES } from '../src/product/port.js';
import { makeSubmissionUrl, readForm, visit, type Page } from './harness/browser.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';
import { answerOnboardingApp, followToPlatform, signInAs } from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { LANGUAGES } from './harness/languages.js';
import {
	CHART_VERSION,
	hideRegistrationTokens,
	makePlatformBridge,
	type PlatformBridge
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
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

interface AskedConnection {
	readonly url: string;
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
	): Promise<{ readonly authorize: URL; readonly callback: Page; readonly page: Page }> => {
		const started = await visit(`${connectionUrl}/setup`);
		if (started.location === null) throw new Error(`The setup went nowhere: ${started.status}`);
		const callback = await answerOnboardingApp(started.location, account, answer);
		const page = await followToPlatform(callback);
		await hideIssuedTokens(started, callback);
		return { authorize: started.location, callback, page };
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
		for (const tenant of [HARBOR, ORCHARD, QUARRY, KILN, FORGE, ANVIL, LATHE, DUNE]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
			await microsoft.control.addUser(tenant.id, tenant.member, 'Member');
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
			for (const scope of [...SESSION_SCOPES, GRANT_SCOPE]) {
				expect(page.html, `${language} ${scope}`).toContain(
					`<code>${scope}</code> ${escapeHtml(text.setup.onboardingPermissions[scope])}`
				);
			}
			for (const scope of SIGN_IN_SCOPES) {
				expect(page.html, `${language} ${scope}`).toContain(
					`<code>${scope}</code> ${escapeHtml(text.permissions[scope])}`
				);
			}
			expect(page.html, language).toContain(escapeHtml(text.setup.roles));
			expect(page.html, language).toContain('Cloud Application Administrator');
			// Each role by the name Microsoft's centers show, the first of them within the second's.
			expect(
				page.html.split('Application Administrator').length - 1,
				language
			).toBeGreaterThanOrEqual(2);
			expect(page.html, language).toContain(`href="${new URL(url).pathname}/setup"`);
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
			expect(asked).toEqual([...SESSION_SCOPES, GRANT_SCOPE]);
			expect(asked).not.toContain('offline_access');
			expect(page.status).toBe(200);
			expect(page.html).toContain(escapeHtml(CATALOGUES.fr.connection.setup.done));
			const held = await microsoft.control.listApplications(HARBOR.id);
			const bridgeApp = held.find(({ appId }) => appId === microsoft.clientId);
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
				setup: 'done'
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
			// An internal user of the tenant links there with no consent page, and one of a tenant that
			// consented to nothing meets Microsoft's request for an administrator's approval.
			const signInUrl = makeBridgeSignInUrl(HARBOR.id);
			const linked = await visit(signInUrl);
			const signedIn = await visit(
				makeSubmissionUrl(readForm(linked.html, signInUrl), { login: HARBOR.member })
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
		'goes on with the consent to the LINAGORA app when the tenant admin declines the onboarding app, and records the tenant as set up by hand',
		async () => {
			const url = await askUrl();

			const { callback, page } = await goThroughOnboarding(url, ORCHARD.admin, 'decline');

			expect(callback.location?.searchParams.get('error')).toBe('access_denied');
			expect(page.status).toBe(200);
			const text = CATALOGUES.fr.connection.setup;
			expect(page.html).toContain(escapeHtml(text.declinedTitle));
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
			expect(connected.html).not.toContain(escapeHtml(CATALOGUES.fr.connection.setup.done));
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
			expect(page.html).toContain(escapeHtml(CATALOGUES.fr.connection.setup.incomplete.grant));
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
				escapeHtml(CATALOGUES.fr.connection.setup.incomplete.application)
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

			expect(page.html).toContain(escapeHtml(CATALOGUES.fr.connection.setup.incomplete.cleanup));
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

			expect(page.html).toContain(escapeHtml(CATALOGUES.fr.connection.setup.done));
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

			expect(page.html).toContain(escapeHtml(CATALOGUES.fr.connection.setup.incomplete.grant));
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
