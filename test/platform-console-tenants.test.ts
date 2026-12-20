import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { visit } from './harness/browser.js';
import { answerConsent, connectAs, followToPlatform, startConsent } from './harness/connections.js';
import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { waitForValue } from './harness/wait.js';

const WAITING = 'waiting for its home tenant';

const ADA: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const OLGA: FakePerson = { email: 'olga.owner@acme.example.test', name: 'Olga Owner' };
const GINA: FakePerson = { email: 'gina.owner@globex.example.test', name: 'Gina Globex' };
const IVAN: FakePerson = { email: 'ivan.owner@initech.example.test', name: 'Ivan Initech' };
const HANA: FakePerson = { email: 'hana.owner@hooli.example.test', name: 'Hana Hooli' };
const UGO: FakePerson = { email: 'ugo.owner@umbrella.example.test', name: 'Ugo Umbrella' };

// Tenants of Microsoft, each with an administrator, which a tenant admin connects through a URL.
const WINGTIP = {
	id: randomUUID(),
	name: 'Wingtip Toys',
	verifiedDomains: ['wingtip.test', 'wingtip.example.test'],
	admin: 'admin@wingtip.test'
};
// Another tenant whose organization has the name of Wingtip's.
const NAMESAKE = {
	id: randomUUID(),
	name: 'wingtip toys',
	verifiedDomains: ['namesake.test'],
	admin: 'admin@namesake.test'
};

// The home tenants of two bridges whose registration cannot pass, as Microsoft would give them.
const HOOLI_HOME = { id: randomUUID(), name: 'Hooli Home', emailDomains: ['hooli.test'] };
const UMBRELLA_HOME = { id: randomUUID(), name: 'Umbrella Home', emailDomains: ['umbrella.test'] };

// The default lifetime of a connection URL, which the platform's settings leave at seven days.
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// A partner tenant that the bridge of Acme holds from the start, whose id is its own.
const FABRIKAM = {
	id: randomUUID(),
	name: 'Fabrikam Partners',
	emailDomains: ['fabrikam.test', 'fabrikam.example.test']
};

// A connection URL not used yet, as the section lists it.
interface PendingConnection {
	readonly id: string;
	readonly role: string;
	readonly failure: { readonly reason: string; readonly at: string } | null;
}

// A record of the trace, as the admin API reads it.
interface TracedChange {
	readonly action: string;
	readonly author: { readonly kind: string; readonly subject?: string; readonly email?: string };
	readonly organizationId: string | null;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe("the console's tenants of an organization", () => {
	let sso: FakeSso;
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let ada: ConsoleSession;
	let olga: ConsoleSession;
	let gina: ConsoleSession;
	let ivan: ConsoleSession;
	let hana: ConsoleSession;
	let ugo: ConsoleSession;
	let anonymous: ReturnType<typeof makeConsoleClient>['callWithoutToken'];
	let acmeBridgeId = '';
	let initechBridgeId = '';

	// A bridge without tenants waits for its home tenant, whose organization the console creates it for.
	const createWaitingBridge = async (organizationId: string): Promise<string> => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: `${organizationId}.example.test`,
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: `https://chat.${organizationId}.example.test`
		});
		expect(created.status).toBe(201);
		return (created.body as { id: string }).id;
	};
	// The trace of an organization, newest first, as a platform admin reads it.
	const readTrace = async (organizationId: string): Promise<readonly TracedChange[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${organizationId}&limit=200`);
		return (page.body as { records: TracedChange[] }).records;
	};

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		directory.setDirectory([
			{
				id: 'acme',
				name: 'Acme Industries',
				domain: 'acme.example.test',
				users: [
					{
						uid: 'olga',
						displayName: OLGA.name,
						mail: OLGA.email,
						role: 'owner'
					}
				]
			},
			{
				id: 'globex',
				name: 'Globex',
				domain: 'globex.example.test',
				users: [{ uid: 'gina', displayName: GINA.name, mail: GINA.email, role: 'owner' }]
			},
			{
				id: 'initech',
				name: 'Initech',
				domain: 'initech.example.test',
				users: [{ uid: 'ivan', displayName: IVAN.name, mail: IVAN.email, role: 'owner' }]
			},
			{
				id: 'hooli',
				name: 'Hooli',
				domain: 'hooli.example.test',
				users: [{ uid: 'hana', displayName: HANA.name, mail: HANA.email, role: 'owner' }]
			},
			{
				id: 'umbrella',
				name: 'Umbrella',
				domain: 'umbrella.example.test',
				users: [{ uid: 'ugo', displayName: UGO.name, mail: UGO.email, role: 'owner' }]
			}
		]);
		workplace = await startFakeWorkplace(new Map());
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email], ldapRest: directory },
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [WINGTIP, NAMESAKE]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
		}
		const client = makeConsoleClient(platform, sso);
		ada = client.signIn(ADA);
		olga = client.signIn(OLGA);
		gina = client.signIn(GINA);
		ivan = client.signIn(IVAN);
		hana = client.signIn(HANA);
		ugo = client.signIn(UGO);
		anonymous = client.callWithoutToken;
		// Acme's bridge waits for its home tenant and holds a partner tenant, Initech's waits with
		// none, and Globex has no bridge.
		acmeBridgeId = await createWaitingBridge('acme');
		initechBridgeId = await createWaitingBridge('initech');
		const tenanted = await platform.callApi('PUT', `/bridges/${acmeBridgeId}/tenants`, {
			partners: [FABRIKAM]
		});
		expect(tenanted.status).toBe(200);
		// The control plane lists no organization, so that no bridge registers: Hooli's creation stops
		// at its registration, still creating, and Umbrella's bridge, which got its home tenant, stays
		// waiting with that step failed.
		const creating = await platform.callApi('POST', '/bridges', {
			organizationId: 'hooli',
			serverName: 'hooli.example.test',
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: 'https://chat.hooli.example.test',
			tenants: { home: HOOLI_HOME, partners: [] }
		});
		expect(creating.status).toBe(502);
		const umbrellaBridgeId = await createWaitingBridge('umbrella');
		const started = await platform.callApi('PUT', `/bridges/${umbrellaBridgeId}/tenants`, {
			home: UMBRELLA_HOME,
			partners: []
		});
		expect(started.status).toBe(502);
	}, 180_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await directory?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	describe('what the section reads', () => {
		it("tells an organization admin their bridge's state, its tenants and the connection URLs not used yet, with the app's id", async () => {
			const answer = await olga.call('GET', '/organizations/acme/tenants');

			expect(answer.status).toBe(200);
			expect(answer.body).toEqual({
				bridge: { state: WAITING, failedStep: null },
				tenants: { home: null, partners: [FABRIKAM] },
				connections: [],
				appId: microsoft.clientId
			});
		});

		it('tells the step a bridge failed at, for a home tenant that was saved and a bridge that did not start', async () => {
			const waiting = await ugo.call('GET', '/organizations/umbrella/tenants');
			const creating = await hana.call('GET', '/organizations/hooli/tenants');

			expect(waiting.body).toMatchObject({
				bridge: { state: WAITING, failedStep: 'registrations' },
				tenants: { home: UMBRELLA_HOME, partners: [] }
			});
			expect(creating.body).toMatchObject({
				bridge: { state: 'creating', failedStep: 'registrations' },
				tenants: { home: HOOLI_HOME, partners: [] }
			});
		});

		it('tells an organization without a bridge so, with no tenant', async () => {
			const answer = await gina.call('GET', '/organizations/globex/tenants');

			expect(answer.body).toEqual({
				bridge: null,
				tenants: { home: null, partners: [] },
				connections: [],
				appId: microsoft.clientId
			});
		});

		it("tells a platform admin the tenants of any organization, and turns away an organization's admin from another's, and a caller without a token", async () => {
			const asPlatformAdmin = await ada.call('GET', '/organizations/acme/tenants');
			const asOtherAdmin = await gina.call('GET', '/organizations/acme/tenants');
			const withoutToken = await anonymous('GET', '/organizations/acme/tenants');

			expect(asPlatformAdmin.status).toBe(200);
			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			expect(withoutToken.status).toBe(401);
		});
	});

	describe('asking a connection URL', () => {
		it('gives the organization admin a URL, once, with its expiry, lists it as pending without it, and records the ask under their name', async () => {
			const before = Date.now();

			const answer = await ivan.call('POST', '/organizations/initech/connections', {
				role: 'home'
			});

			expect(answer.status).toBe(201);
			const { connection } = answer.body as {
				connection: { id: string; role: string; url: string; expiresAt: string };
			};
			expect(connection).toEqual({
				id: expect.stringMatching(/^[0-9a-f-]{36}$/) as string,
				role: 'home',
				url: expect.stringMatching(
					/^http:\/\/127\.0\.0\.1:\d+\/connect\/[A-Za-z0-9_-]{43}$/
				) as string,
				expiresAt: expect.any(String) as string
			});
			expect(connection.url.startsWith(`${platform.publicUrl}/connect/`)).toBe(true);
			const token = connection.url.split('/').at(-1) ?? '';
			platform.logGuard.addCanary(token);
			expect(Math.abs(Date.parse(connection.expiresAt) - (before + SEVEN_DAYS_MS))).toBeLessThan(
				60_000
			);
			expect(answer.headers.get('cache-control')).toBe('no-store');
			// The list shows the URL as pending, and never the URL: the platform keeps a hash of its token.
			const listed = await ivan.call('GET', '/organizations/initech/tenants');
			expect(listed.body).toMatchObject({
				connections: [
					{
						id: connection.id,
						role: 'home',
						expiresAt: connection.expiresAt,
						createdAt: expect.any(String) as string,
						failure: null
					}
				]
			});
			expect(JSON.stringify(listed.body)).not.toContain(token);
			const [record] = await readTrace('initech');
			expect(record).toMatchObject({
				action: 'connection.ask',
				outcome: 'done',
				organizationId: 'initech',
				author: { kind: 'person', subject: IVAN.email, email: IVAN.email },
				targets: [
					{ kind: 'bridge', id: initechBridgeId, change: null },
					{ kind: 'connection', id: connection.id, change: 'added' }
				]
			});
		});

		it("refuses what asks for no connection, and records each refusal under the person's name: no role, no bridge, a bridge that takes no tenant, a home tenant it has", async () => {
			const noRole = await ivan.call('POST', '/organizations/initech/connections', {
				role: 'owner'
			});
			const extraKey = await ivan.call('POST', '/organizations/initech/connections', {
				role: 'partner',
				bridge: 'other'
			});
			const noBridge = await gina.call('POST', '/organizations/globex/connections', {
				role: 'home'
			});
			const creating = await hana.call('POST', '/organizations/hooli/connections', {
				role: 'partner'
			});
			const homeAgain = await ugo.call('POST', '/organizations/umbrella/connections', {
				role: 'home'
			});
			const partnerAnyway = await ugo.call('POST', '/organizations/umbrella/connections', {
				role: 'partner'
			});

			expect(noRole).toMatchObject({ status: 400, body: { error: 'invalid' } });
			expect(extraKey).toMatchObject({ status: 400, body: { error: 'invalid' } });
			expect(noBridge).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(creating).toMatchObject({ status: 409, body: { error: 'not running' } });
			expect(homeAgain).toMatchObject({ status: 409, body: { error: 'home tenant exists' } });
			// A bridge that waits with its home tenant saved, and failed to start, takes partner tenants.
			expect(partnerAnyway.status).toBe(201);
			platform.logGuard.addCanary(
				(partnerAnyway.body as { connection: { url: string } }).connection.url.split('/').at(-1) ??
					''
			);
			// What each person's asks came to, newest first.
			const outcomes = async (organizationId: string, person: FakePerson) =>
				(await readTrace(organizationId))
					.filter(
						({ action, author }) => action === 'connection.ask' && author.email === person.email
					)
					.map(({ outcome, targets }) => ({ outcome, kinds: targets.map(({ kind }) => kind) }));
			expect(await outcomes('initech', IVAN)).toEqual([
				{ outcome: 'invalid', kinds: ['bridge'] },
				{ outcome: 'invalid', kinds: ['bridge'] },
				{ outcome: 'done', kinds: ['bridge', 'connection'] }
			]);
			expect(await outcomes('globex', GINA)).toEqual([{ outcome: 'not found', kinds: [] }]);
			expect(await outcomes('hooli', HANA)).toEqual([
				{ outcome: 'not running', kinds: ['bridge'] }
			]);
			expect(await outcomes('umbrella', UGO)).toEqual([
				{ outcome: 'done', kinds: ['bridge', 'connection'] },
				{ outcome: 'home tenant exists', kinds: ['bridge'] }
			]);
		});

		it("is the scope's: an admin of another organization, and a caller with no token, ask nothing", async () => {
			const before = (await readTrace('acme')).length;

			const asOtherAdmin = await gina.call('POST', '/organizations/acme/connections', {
				role: 'partner'
			});
			const withoutToken = await anonymous('POST', '/organizations/acme/connections', {
				role: 'partner'
			});

			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			expect(withoutToken.status).toBe(401);
			expect((await readTrace('acme')).length).toBe(before);
			const listed = await olga.call('GET', '/organizations/acme/tenants');
			expect(listed.body).toMatchObject({ connections: [] });
		});
	});

	describe('revoking a connection URL', () => {
		// Asks a URL of Acme's for a partner tenant as Olga, and gives it with its id.
		const askAsOlga = async (): Promise<{ id: string; url: string; expiresAt: string }> => {
			const asked = await olga.call('POST', '/organizations/acme/connections', {
				role: 'partner'
			});
			expect(asked.status).toBe(201);
			const { connection } = asked.body as {
				connection: { id: string; url: string; expiresAt: string };
			};
			platform.logGuard.addCanary(connection.url.split('/').at(-1) ?? '');
			return connection;
		};

		it('revokes a pending URL as the organization admin, whose page then says so, and records it under their name', async () => {
			const asked = await askAsOlga();

			const revoked = await olga.call('DELETE', `/organizations/acme/connections/${asked.id}`);

			expect(revoked).toMatchObject({
				status: 200,
				body: {
					connection: {
						id: asked.id,
						role: 'partner',
						expiresAt: asked.expiresAt,
						revokedAt: expect.any(String) as string
					}
				}
			});
			const listed = await olga.call('GET', '/organizations/acme/tenants');
			expect(listed.body).toMatchObject({ connections: [] });
			const [revocation] = await readTrace('acme');
			expect(revocation).toMatchObject({
				action: 'connection.revoke',
				outcome: 'done',
				organizationId: 'acme',
				author: { kind: 'person', subject: OLGA.email, email: OLGA.email },
				targets: [
					{ kind: 'bridge', id: acmeBridgeId, change: null },
					{ kind: 'connection', id: asked.id, change: 'removed' }
				]
			});
			// What a tenant admin meets at the URL is recorded under the name of whoever asked for it.
			const page = await visit(asked.url, { 'accept-language': 'en' });
			expect(page.html).toContain('Connection URL revoked');
			const [attempt] = await readTrace('acme');
			expect(attempt).toMatchObject({
				action: 'connection.use',
				outcome: 'failed',
				step: 'open',
				reason: 'revoked',
				author: { kind: 'person', email: OLGA.email }
			});
		});

		it("refuses a URL that was revoked already, and one that is not the organization's, and says so by a code", async () => {
			const asked = await askAsOlga();
			const ofOtherOrganization = await ivan.call('POST', '/organizations/initech/connections', {
				role: 'partner'
			});
			const otherId = (ofOtherOrganization.body as { connection: { id: string } }).connection.id;
			platform.logGuard.addCanary(
				(ofOtherOrganization.body as { connection: { url: string } }).connection.url
					.split('/')
					.at(-1) ?? ''
			);
			await olga.call('DELETE', `/organizations/acme/connections/${asked.id}`);

			const again = await olga.call('DELETE', `/organizations/acme/connections/${asked.id}`);
			const unknown = await olga.call('DELETE', `/organizations/acme/connections/${randomUUID()}`);
			const notAnId = await olga.call('DELETE', '/organizations/acme/connections/not-an-id');
			const other = await olga.call('DELETE', `/organizations/acme/connections/${otherId}`);

			expect(again).toMatchObject({ status: 409, body: { error: 'revoked' } });
			expect(unknown).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(notAnId).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(other).toMatchObject({ status: 404, body: { error: 'not found' } });
			// Initech's URL is still pending, and each refusal is recorded by its outcome.
			const initech = await ivan.call('GET', '/organizations/initech/tenants');
			expect(initech.body).toMatchObject({
				connections: expect.arrayContaining([expect.objectContaining({ id: otherId })]) as unknown[]
			});
			const outcomes = (await readTrace('acme'))
				.filter(({ action }) => action === 'connection.revoke')
				.map(({ outcome }) => outcome);
			expect(outcomes.slice(0, 4)).toEqual(['not found', 'not found', 'not found', 'revoked']);
		});

		it("is the scope's: an admin of another organization revokes nothing", async () => {
			const asked = await askAsOlga();

			const asOtherAdmin = await gina.call('DELETE', `/organizations/acme/connections/${asked.id}`);

			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			const listed = await olga.call('GET', '/organizations/acme/tenants');
			expect(listed.body).toMatchObject({
				connections: [expect.objectContaining({ id: asked.id })]
			});
			await olga.call('DELETE', `/organizations/acme/connections/${asked.id}`);
		});
	});

	describe("a tenant admin's connection through a URL the console asked for", () => {
		// Asks a URL of Initech's as Ivan, and gives it with its id.
		const askAsIvan = async (role: 'home' | 'partner'): Promise<{ id: string; url: string }> => {
			const asked = await ivan.call('POST', '/organizations/initech/connections', { role });
			expect(asked.status).toBe(201);
			const { connection } = asked.body as { connection: { id: string; url: string } };
			platform.logGuard.addCanary(connection.url.split('/').at(-1) ?? '');
			return connection;
		};
		const listPending = async (): Promise<readonly PendingConnection[]> =>
			(
				(await ivan.call('GET', '/organizations/initech/tenants')).body as {
					connections: PendingConnection[];
				}
			).connections;

		it("connects a partner tenant, which the section then holds with the name and the domains Microsoft gave, and records the use under the organization admin's name", async () => {
			const asked = await askAsIvan('partner');

			const connected = await connectAs(asked.url, WINGTIP.admin, { 'accept-language': 'en' });

			expect(connected.status).toBe(200);
			expect(connected.html).toContain('Tenant connected');
			const read = await ivan.call('GET', '/organizations/initech/tenants');
			expect(read.body).toMatchObject({
				bridge: { state: WAITING, failedStep: null },
				tenants: {
					home: null,
					partners: [{ id: WINGTIP.id, name: WINGTIP.name, emailDomains: WINGTIP.verifiedDomains }]
				}
			});
			expect((await listPending()).map(({ id }) => id)).not.toContain(asked.id);
			// The page answers once the tenant is saved, and the trace tells the use once it ended.
			const use = await waitForValue(
				async () =>
					(await readTrace('initech')).find(({ action }) => action === 'connection.use') ?? null,
				'the trace to tell the use'
			);
			expect(use).toMatchObject({
				action: 'connection.use',
				outcome: 'done',
				organizationId: 'initech',
				author: { kind: 'person', subject: IVAN.email, email: IVAN.email },
				targets: [
					{ kind: 'bridge', id: initechBridgeId, change: 'changed' },
					{ kind: 'tenant', id: WINGTIP.id, change: 'added' },
					{ kind: 'connection', id: asked.id, change: 'removed' }
				]
			});
			// A URL that connected a tenant is spent: it cannot be revoked.
			const revoked = await ivan.call('DELETE', `/organizations/initech/connections/${asked.id}`);
			expect(revoked).toMatchObject({ status: 409, body: { error: 'used' } });
		});

		it('tells, for each URL that stays pending, why the last attempt through it failed, by a code', async () => {
			const declined = await askAsIvan('partner');
			const namesake = await askAsIvan('partner');
			const repeated = await askAsIvan('partner');
			const untried = await askAsIvan('partner');

			// A consent that the tenant admin declines, a tenant whose name another tenant of the bridge
			// has, and a tenant that the bridge holds already.
			const atConsent = await answerConsent(
				await startConsent(declined.url),
				WINGTIP.admin,
				'decline'
			);
			const afterDecline = await followToPlatform(atConsent, { 'accept-language': 'en' });
			const afterNamesake = await connectAs(namesake.url, NAMESAKE.admin, {
				'accept-language': 'en'
			});
			const afterRepeat = await connectAs(repeated.url, WINGTIP.admin, {
				'accept-language': 'en'
			});

			expect(afterDecline.html).toContain('Consent not given');
			expect(afterNamesake.html).toContain('Name already taken');
			expect(afterRepeat.html).toContain('Tenant already connected');
			const reasons = new Map(
				(await listPending()).map(({ id, failure }) => [id, failure?.reason ?? null])
			);
			expect(reasons.get(declined.id)).toBe('consent refused');
			expect(reasons.get(namesake.id)).toBe('name taken');
			expect(reasons.get(repeated.id)).toBe('already connected');
			expect(reasons.get(untried.id)).toBeNull();
			const failure = (await listPending()).find(({ id }) => id === declined.id)?.failure;
			expect(Date.now() - Date.parse(failure?.at ?? '')).toBeLessThan(60_000);
		});
	});
});
