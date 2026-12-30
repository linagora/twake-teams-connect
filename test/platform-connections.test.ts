import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { SIGN_IN_SCOPES } from '../src/product/port.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { type Page } from './harness/browser.js';
import {
	answerConsent,
	connectAs,
	followToPlatform,
	signInAs,
	startConsent,
	visitAsTenantAdmin as visit
} from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { expectPageInLanguage, LANGUAGE_CHOICES, type Language } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';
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

const ORGANIZATION = 'org-connections';
const RESTART_TIMEOUT_MS = 180_000;

// The bridge starts with its home tenant alone: the tenants the tests connect come after.
const teams = makeTestTeams([]);

// Tenants of Microsoft, each with an administrator, whose organization Graph reads.
const NORTHWIND = {
	id: randomUUID(),
	name: 'Northwind SA',
	verifiedDomains: ['northwind.onmicrosoft.com', 'Northwind.test'],
	admin: 'nora@northwind.test'
};
const ALPINE = {
	id: randomUUID(),
	name: 'Alpine Ski House',
	verifiedDomains: ['alpine.test'],
	admin: 'alain@alpine.test'
};
// Another tenant whose organization has Northwind's name, as another company may.
const NORTHWIND_NAME = {
	id: randomUUID(),
	name: 'northwind sa',
	verifiedDomains: ['namesake.test'],
	admin: 'nina@namesake.test'
};

// A tenant whose organization lists no verified domain, as the bridge takes no tenant without one.
const BARE = {
	id: randomUUID(),
	name: 'Bare Tenant',
	verifiedDomains: [] as string[],
	admin: 'barbara@bare.test'
};

// A tenant that two connection URLs name, for the platform to be asked twice at once.
const SUMMIT = {
	id: randomUUID(),
	name: 'Summit Outfitters',
	verifiedDomains: ['summit.test'],
	admin: 'admin@summit.test'
};

// The title of the page a connection URL opens, and of the page of a URL that matches no
// connection, in each language of the pages.
const CONNECT_TITLES: Readonly<Record<Language, string>> = {
	de: 'Ihren Microsoft 365-Mandanten verbinden',
	en: 'Connect your Microsoft 365 tenant',
	es: 'Conectar su inquilino de Microsoft 365',
	fr: 'Connecter votre tenant Microsoft 365',
	it: 'Connettere il proprio tenant Microsoft 365',
	ru: 'Подключение вашего арендатора Microsoft 365',
	vi: 'Kết nối tenant Microsoft 365 của bạn'
};
const UNKNOWN_TITLES: Readonly<Record<Language, string>> = {
	de: 'Unbekannte Verbindungs-URL',
	en: 'Unknown connection URL',
	es: 'URL de conexión desconocida',
	fr: 'URL de connexion inconnue',
	it: 'URL di connessione sconosciuto',
	ru: 'Неизвестный URL-адрес подключения',
	vi: 'URL kết nối không xác định'
};

// How each language writes the day and the hour a connection URL expires, in UTC: the page gives
// no more than the shape, since the instant is the platform's clock plus the URL's lifetime.
const EXPIRY_DATES: Readonly<Record<Language, RegExp>> = {
	de: /\d{1,2}\. \p{L}+ \d{4} um \d{2}:\d{2} UTC/u,
	en: /\p{L}+ \d{1,2}, \d{4} at \d{1,2}:\d{2}\s[AP]M UTC/u,
	es: /\d{1,2} de \p{L}+ de \d{4} a las \d{1,2}:\d{2} UTC/u,
	fr: /(?:1er|\d{1,2}) \p{L}+ \d{4} à \d{2}:\d{2} UTC/u,
	it: /\d{1,2} \p{L}+ \d{4} alle ore \d{2}:\d{2} UTC/u,
	ru: /\d{1,2} \p{L}+ \d{4} г\. в \d{2}:\d{2} UTC/u,
	vi: /lúc \d{2}:\d{2} \d{1,2} tháng \d{1,2}, \d{4} UTC/u
};

interface AskedConnection {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: string;
	readonly url: string;
	readonly expiresAt: string;
}

interface TracedUse {
	readonly author: { readonly kind: string };
	readonly organizationId: string | null;
	readonly outcome: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe('a tenant admin connects a tenant through a connection URL', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridge: PlatformBridge;

	const ask = (role: string, id: string = bridge.id) =>
		platform.callApi('POST', `/bridges/${id}/connections`, { role });
	// A URL for a tenant to connect, whose token joins the canaries: no log line may hold it.
	const askUrl = async (role: 'home' | 'partner' = 'partner'): Promise<string> => {
		const asked = await ask(role);
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as AskedConnection;
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	const readTenants = async (): Promise<unknown> =>
		((await platform.callApi('GET', `/bridges/${bridge.id}`)).body as { tenants: unknown }).tenants;
	const readPartnerNames = async (): Promise<string[]> =>
		((await readTenants()) as { partners: { name: string }[] }).partners.map(({ name }) => name);
	// The trace's records of a URL's use, oldest first.
	const readUses = async (): Promise<TracedUse[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`);
		const records = (page.body as { records: (TracedUse & { action: string })[] }).records;
		return records.filter(({ action }) => action === 'connection.use').reverse();
	};
	// The platform answers a tenant admin once their tenant is saved, and the bridge runs with it a
	// moment later, which the trace tells by the use's record.
	const waitForUses = (count: number): Promise<TracedUse[]> =>
		waitForValue(
			async () => {
				const uses = await readUses();
				return uses.length >= count ? uses : null;
			},
			'the bridge to run with the tenant',
			{ timeoutMs: RESTART_TIMEOUT_MS }
		);
	// Every token Microsoft issued, and the codes and states that passed through the browser, are
	// canaries.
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

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		// The platform's app registration lists the redirect URIs of the connection, as its script adds.
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [NORTHWIND, ALPINE, NORTHWIND_NAME, BARE, SUMMIT]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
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

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("gives a platform admin a connection URL under the platform's public address, from the API and the command line, and keeps no token", async () => {
		const asked = await ask('partner');
		const fromCommandLine = JSON.parse(
			await platform.runCli(['bridges', 'connection-url', bridge.id, '--role', 'partner'])
		) as AskedConnection;

		const connection = asked.body as AskedConnection;
		expect(asked.status).toBe(201);
		expect(connection).toMatchObject({ bridgeId: bridge.id, role: 'partner' });
		expect(connection.url).toMatch(
			new RegExp(`^${platform.publicUrl.replaceAll('.', '\\.')}/connect/[A-Za-z0-9_-]{43}$`)
		);
		expect(Date.parse(connection.expiresAt)).toBeGreaterThan(Date.now());
		expect(fromCommandLine).toMatchObject({ bridgeId: bridge.id, role: 'partner' });
		expect(fromCommandLine.url).not.toBe(connection.url);
		// The platform keeps the hash of each token alone: the dump of its database holds no URL's.
		const tokens = [connection.url, fromCommandLine.url].map(
			(url) => new URL(url).pathname.split('/').at(-1) ?? ''
		);
		for (const token of tokens) platform.logGuard.addCanary(token);
		const dump = await platform.dumpDatabase();
		for (const token of tokens) expect(dump).not.toContain(token);
	});

	it('refuses a connection URL for the home tenant while the bridge has one, for a bridge that does not exist and for a role it does not know', async () => {
		const answers = [
			await ask('home'),
			await ask('partner', '0123456789ab'),
			await ask('guest'),
			await platform.callApi('POST', `/bridges/${bridge.id}/connections`, {}),
			await platform.callApi('POST', `/bridges/${bridge.id}/connections`, { role: 'partner' }, {})
		];
		const withoutRole = await platform.runCliToItsEnd(['bridges', 'connection-url', bridge.id]);

		expect(answers.map(({ status }) => status)).toEqual([409, 404, 400, 400, 401]);
		expect(answers[0]?.body).toEqual({ error: 'home tenant exists' });
		expect(withoutRole.exitCode).toBe(1);
		expect(withoutRole.stderr.join('\n')).toMatch(
			/connection-url <bridge id> --role <home\|partner>/
		);
	});

	it("opens a page that names the organization, the role and the app's permissions, in French and in English, and sends the tenant admin to Microsoft's admin consent", async () => {
		const url = await askUrl();

		const french = await visit(url, { 'accept-language': 'fr-FR,fr;q=0.9,en;q=0.8' });
		const english = await visit(url, { 'accept-language': 'ja;q=0.9,en-GB;q=0.8,fr;q=0.2' });
		const neither = await visit(url, { 'accept-language': 'pt-BR,pt;q=0.9' });
		const framing = await fetch(url);
		const consentStart = await startConsent(url);

		expect(french.status).toBe(200);
		expect(french.html).toContain('<html lang="fr">');
		expect(french.html).toContain(`${SERVER_NAME} vous demande de connecter votre tenant`);
		expect(french.html).toContain('comme un tenant partenaire');
		expect(french.html).toContain('Continuer vers Microsoft');
		expect(english.html).toContain('<html lang="en">');
		expect(english.html).toContain(`${SERVER_NAME} asks you to connect your Microsoft 365 tenant`);
		expect(english.html).toContain('as a partner tenant');
		expect(english.html).toContain('Continue to Microsoft');
		expect(neither.html).toContain('<html lang="fr">');
		for (const scope of SIGN_IN_SCOPES) {
			expect(french.html).toContain(`<code>${scope}</code>`);
			expect(english.html).toContain(`<code>${scope}</code>`);
		}
		expect(framing.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
		expect(framing.headers.get('cache-control')).toBe('no-store');
		expect(framing.headers.get('referrer-policy')).toBe('no-referrer');
		// A platform that sets no tenant up has no boxes: the way by hand consents to the app's own permissions
		// alone, and the page has no form, so that no form may send anywhere.
		for (const page of [french, english]) {
			expect(page.html).not.toContain('<form');
			expect(page.html).not.toContain('type="checkbox"');
			expect(page.html).not.toContain(makePageText('fr', CATALOGUES.fr.connection.optional.title));
			expect(page.html).not.toContain(makePageText('en', CATALOGUES.en.connection.optional.title));
		}
		expect(framing.headers.get('content-security-policy')).toContain("form-action 'none'");
		// The button leads to Microsoft's admin consent for the permissions the app registers, at the
		// tenant the administrator signs in to, and back to the platform's callback.
		expect(consentStart.status).toBe(302);
		const consent = consentStart.location ?? new URL('http://none.invalid');
		expect(`${consent.origin}${consent.pathname}`).toBe(
			`${microsoft.authorityUrl}/organizations/v2.0/adminconsent`
		);
		expect(Object.fromEntries(consent.searchParams)).toEqual({
			client_id: microsoft.clientId,
			scope: 'https://graph.microsoft.com/.default',
			redirect_uri: makeConsentRedirectUri(platform.publicUrl),
			state: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/) as string
		});
		platform.logGuard.addCanary(consent.searchParams.get('state') ?? '');
	});

	it('opens its pages in the language the browser prefers among the seven, writes the expiry as that language does, names the language for the browser and for a screen reader, and lets no cache give it to a reader of another', async () => {
		const url = await askUrl();
		const unknown = `${platform.publicUrl}/connect/no-such-token`;

		const answers = await Promise.all(
			LANGUAGE_CHOICES.map(async ([acceptLanguage, language]) => ({
				acceptLanguage,
				language,
				connect: await visit(url, { 'accept-language': acceptLanguage }),
				failure: await visit(unknown, { 'accept-language': acceptLanguage })
			}))
		);

		for (const { acceptLanguage, language, connect, failure } of answers) {
			expect(connect.status, acceptLanguage).toBe(200);
			expect(connect.html, acceptLanguage).toContain(`<h1>${CONNECT_TITLES[language]}</h1>`);
			expect(connect.html, acceptLanguage).toMatch(EXPIRY_DATES[language]);
			expect(failure.status, acceptLanguage).toBe(404);
			expect(failure.html, acceptLanguage).toContain(`<h1>${UNKNOWN_TITLES[language]}</h1>`);
			for (const page of [connect, failure]) expectPageInLanguage(page, language, acceptLanguage);
		}
	});

	it('stops at startup, naming the variable, when the app registration it connects tenants with is missing or invalid, or an address of Microsoft is not one', async () => {
		const start = (settings: Record<string, string>) =>
			startPlatform(inject('postgresAdminUrl'), workplace, { settings });

		await expect(start({ BRIDGE_MICROSOFT_CLIENT_ID: '' })).rejects.toThrow(
			/BRIDGE_MICROSOFT_CLIENT_ID.*Missing/s
		);
		await expect(start({ BRIDGE_MICROSOFT_CLIENT_SECRET: '' })).rejects.toThrow(
			/BRIDGE_MICROSOFT_CLIENT_SECRET.*Neither a client secret nor/s
		);
		await expect(start({ MICROSOFT_AUTHORITY_URL: 'login.example' })).rejects.toThrow(
			/MICROSOFT_AUTHORITY_URL.*Not an http\(s\) URL/s
		);
	});

	it("says in the browser's language that a connection URL is unknown", async () => {
		const unknown = `${platform.publicUrl}/connect/no-such-token`;

		const french = await visit(unknown);
		const english = await visit(unknown, { 'accept-language': 'en' });
		const noConsent = await visit(`${unknown}/consent`, { 'accept-language': 'en' });

		expect(french.status).toBe(404);
		expect(french.html).toContain('URL de connexion inconnue');
		expect(english.status).toBe(404);
		expect(english.html).toContain('Unknown connection URL');
		expect(noConsent.status).toBe(404);
	});

	it(
		"connects a partner tenant: the tenant admin consents, signs in once, the platform reads the tenant's organization, keeps no token and the bridge restarts with the tenant",
		async () => {
			const url = await askUrl();
			const starts = platform.findBridgeStarts(bridge.id).length;

			const consented = await answerConsent(await startConsent(url), NORTHWIND.admin);
			const callback = consented.location ?? new URL('http://none.invalid');
			const signInRedirect = await followToPlatform(consented);
			const authorize = signInRedirect.location ?? new URL('http://none.invalid');
			const signedIn = await signInAs(signInRedirect, NORTHWIND.admin);
			await hideIssuedTokens(consented, signInRedirect, signedIn);
			const connected = await followToPlatform(signedIn);
			await hideIssuedTokens();
			await waitForUses(1);

			// Microsoft's answer to the consent carries the tenant, which the platform signs in to.
			expect(`${callback.origin}${callback.pathname}`).toBe(
				makeConsentRedirectUri(platform.publicUrl)
			);
			expect(callback.searchParams.get('admin_consent')).toBe('True');
			expect(callback.searchParams.get('tenant')).toBe(NORTHWIND.id);
			expect(await microsoft.control.hasConsented(NORTHWIND.id)).toBe(true);
			// The sign-in is the consented tenant's, for the profile alone, with a code challenge, and
			// comes back to the platform's callback.
			expect(`${authorize.origin}${authorize.pathname}`).toBe(
				`${microsoft.authorityUrl}/${NORTHWIND.id}/oauth2/v2.0/authorize`
			);
			expect(Object.fromEntries(authorize.searchParams)).toMatchObject({
				client_id: microsoft.clientId,
				response_type: 'code',
				redirect_uri: makeSignInRedirectUri(platform.publicUrl),
				scope: 'User.Read',
				code_challenge_method: 'S256'
			});
			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connecté');
			expect(connected.html).toContain(NORTHWIND.name);
			// The page says what is left in the tenant: require assignment, then the guest accounts to
			// invite and to assign, and the partner tenant's script, which takes the app's id. No step
			// adds a guest account to a team, which Teams does not need to chat with it.
			expect(connected.html.match(/<li>/g)).toHaveLength(3);
			expect(connected.html).toContain('Exiger l’attribution');
			expect(connected.html).toContain('Inviter les comptes invités');
			expect(connected.html).toContain('Attribuer les comptes invités à l’application');
			expect(connected.html).not.toMatch(/équipe/i);
			expect(connected.html).toContain(`AppId est ${microsoft.clientId}`);
			// The tenant's name is its display name, and its domains are its verified domains.
			// Each is set up by hand: this platform knows no onboarding app.
			expect(await readTenants()).toEqual({
				home: { ...toTenantSetting(teams.home), setup: 'byHand' },
				partners: [
					{
						id: NORTHWIND.id,
						name: NORTHWIND.name,
						emailDomains: ['northwind.onmicrosoft.com', 'northwind.test'],
						setup: 'byHand'
					}
				]
			});
			// The trace records the use, by ids: the tenant added, as the command line that asked for the
			// URL.
			expect(await readUses()).toMatchObject([
				{
					author: { kind: 'command-line' },
					organizationId: ORGANIZATION,
					outcome: 'done',
					targets: [
						{ kind: 'bridge', id: bridge.id, change: 'changed' },
						{ kind: 'tenant', id: NORTHWIND.id, change: 'added' },
						{ kind: 'connection', id: expect.any(String) as string, change: 'removed' }
					]
				}
			]);
			// The bridge restarted with the tenant, and plays it: a platform that finds a port taken by
			// another run starts it again on others meanwhile.
			expect(platform.findBridgeStarts(bridge.id).length).toBeGreaterThan(starts);
			await waitForValue(async () => {
				try {
					return await bridge.simulator.addUser(NORTHWIND.id, 'bruno@northwind.test', 'Guest');
				} catch {
					return null;
				}
			}, 'the bridge to play the new tenant');
			// The platform kept no token of the sign-in, in its database or its logs.
			const dump = await platform.dumpDatabase();
			for (const token of await microsoft.control.listIssuedTokens()) {
				expect(dump).not.toContain(token);
			}
		},
		RESTART_TIMEOUT_MS
	);

	it(
		'serves a connection URL once: it connects the tenant that consented and signed in, and no other through the same URL',
		async () => {
			const url = await askUrl();
			const starts = platform.findBridgeStarts(bridge.id).length;

			const connected = await connectAs(url, ALPINE.admin, { 'accept-language': 'en' });
			await waitForUses(2);
			const again = await visit(url, { 'accept-language': 'en' });
			const againConsent = await startConsent(url);

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('<html lang="en">');
			expect(connected.html).toContain('Tenant connected');
			expect(connected.html).toContain('What is left to do in your tenant');
			expect(connected.html).toContain(ALPINE.name);
			expect(platform.findBridgeStarts(bridge.id).length).toBeGreaterThan(starts);
			expect(again.status).toBe(410);
			expect(again.html).toContain('Connection URL already used');
			expect(againConsent.status).toBe(410);
			expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name]);
		},
		RESTART_TIMEOUT_MS
	);

	it('connects nothing when the tenant admin declines the consent, takes Microsoft’s answer once, and serves the URL again', async () => {
		const url = await askUrl();
		const starts = platform.findBridgeStarts(bridge.id).length;

		const declined = await answerConsent(await startConsent(url), NORTHWIND_NAME.admin, 'decline');
		const refused = await followToPlatform(declined);
		const replayed = await followToPlatform(declined);
		const stale = await visit(
			`${platform.publicUrl}/connect/signin/callback?code=none&state=none`,
			{ 'accept-language': 'en' }
		);
		const opened = await visit(url);

		expect(refused.status).toBe(400);
		expect(refused.html).toContain('Consentement non donné');
		// An answer of Microsoft that served, or that no leg of the platform asked for, ends on a page
		// that says to open the URL again.
		expect(replayed.status).toBe(400);
		expect(replayed.html).toContain('Étape expirée');
		expect(stale.status).toBe(400);
		expect(stale.html).toContain('Step expired');
		expect(opened.status).toBe(200);
		expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name]);
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts);
	});

	it('refuses a tenant the bridge has already, and a tenant whose name another of its tenants has, and leaves its tenants as they were', async () => {
		const url = await askUrl();
		const starts = platform.findBridgeStarts(bridge.id).length;

		const already = await connectAs(url, NORTHWIND.admin);
		// The URL still serves: nothing was connected through it.
		const namesake = await connectAs(url, NORTHWIND_NAME.admin);

		expect(already.status).toBe(409);
		expect(already.html).toContain('Tenant déjà connecté');
		expect(namesake.status).toBe(409);
		expect(namesake.html).toContain('Nom déjà pris');
		expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name]);
		expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts);
	});

	it('connects nothing for a tenant whose organization lists no verified domain, and serves the URL again', async () => {
		const url = await askUrl();

		const refused = await connectAs(url, BARE.admin);
		const opened = await visit(url);

		expect(refused.status).toBe(502);
		expect(refused.html).toContain('Tenant illisible');
		expect(opened.status).toBe(200);
		expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name]);
	});

	it('refuses an account of another tenant than the one that consented, who signs in to its page, and leaves the tenants as they were', async () => {
		const url = await askUrl();

		const consented = await answerConsent(await startConsent(url), NORTHWIND_NAME.admin);
		const signInRedirect = await followToPlatform(consented);
		// The browser goes to another tenant's page than the platform sent it to, and signs in there.
		const signedIn = await signInAs(signInRedirect, ALPINE.admin, ALPINE.id);
		await hideIssuedTokens(consented, signInRedirect, signedIn);
		const refused = await followToPlatform(signedIn);

		expect(refused.status).toBe(403);
		expect(refused.html).toContain('Autre tenant que celui qui a consenti');
		expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name]);
	});

	it(
		'refuses a tenant that another connection URL joined to the bridge while this one waited for Microsoft, and serves the URL again',
		async () => {
			const first = await askUrl();
			const second = await askUrl();
			// The platform has read the bridge when it asks Graph for the organization: the tenant's other
			// URL connects the tenant meanwhile.
			const joinedMeanwhile: { page: Page | null } = { page: null };
			microsoft.beforeNextOrganization(async () => {
				joinedMeanwhile.page = await connectAs(second, SUMMIT.admin);
			});

			const refused = await connectAs(first, SUMMIT.admin, { 'accept-language': 'en' });
			const opened = await visit(first);
			const used = await visit(second);

			expect(joinedMeanwhile.page?.status).toBe(200);
			expect(refused.status).toBe(409);
			expect(refused.html).toContain('Tenant already connected');
			// Only the URL that connected the tenant is used.
			expect(opened.status).toBe(200);
			expect(used.status).toBe(410);
			expect(await readPartnerNames()).toEqual([NORTHWIND.name, ALPINE.name, SUMMIT.name]);
			// The trace has the use that connected the tenant, the one the bridge refused, which touched
			// nothing of its tenants, and the visit of the URL that was used, which failed. The first two
			// ended one right after the other, and each is recorded once it ended, out of the bridge's
			// turn: either can come first in the trace, so that they are told apart by what they did.
			const isConnectedUse = ({ targets }: TracedUse): boolean =>
				targets.some(({ id, change }) => id === SUMMIT.id && change === 'added');
			const uses = await waitForValue(async () => {
				const read = await readUses();
				return read.some(isConnectedUse) ? read : null;
			}, 'the record of the use that connected the tenant');
			expect(uses.find(isConnectedUse)).toMatchObject({ outcome: 'done' });
			expect(uses.filter(({ outcome }) => outcome === 'invalid').at(-1)).toMatchObject({
				targets: [
					{ kind: 'bridge', id: bridge.id, change: null },
					{ kind: 'connection', id: expect.any(String) as string, change: null }
				]
			});
			expect(uses.filter(({ outcome }) => outcome === 'failed').at(-1)).toMatchObject({
				step: 'open',
				reason: 'used'
			});
		},
		RESTART_TIMEOUT_MS
	);
});
