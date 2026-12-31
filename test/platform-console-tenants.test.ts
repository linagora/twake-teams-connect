import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { visit } from './harness/browser.js';
import { answerConsent, connectAs, followToPlatform, startConsent } from './harness/connections.js';
import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { saveAssignedAccount } from './harness/postgres.js';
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
// Another, so that a name can be taken.
const NORTHWIND_TRADERS = {
	id: randomUUID(),
	name: 'Northwind Traders',
	emailDomains: ['northwind.test']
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

// Acme's bridge is shared by the blocks below, and each test leaves it as the next one reads it: the
// tests depend on the order they are written in, which a file's tests keep, running one after the
// other.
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
		const { id } = created.body as { id: string };
		await signAgreement(platform, id);
		return id;
	};
	// The trace of an organization, newest first, as a platform admin reads it.
	const readTrace = async (organizationId: string): Promise<readonly TracedChange[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${organizationId}&limit=200`);
		return (page.body as { records: TracedChange[] }).records;
	};
	// A change of the tenants answers once its tenants are saved, and the trace tells it once it ended.
	const waitForPersonChange = (organizationId: string, action: string): Promise<TracedChange> =>
		waitForValue(
			async () =>
				(await readTrace(organizationId)).find(
					(record) => record.action === action && record.author.kind === 'person'
				) ?? null,
			`the trace to tell a ${action} of a person`
		);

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
			partners: [FABRIKAM, NORTHWIND_TRADERS]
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
				tenants: {
					home: null,
					partners: [FABRIKAM, NORTHWIND_TRADERS].map((tenant) => ({ ...tenant, setup: 'byHand' }))
				},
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
				// A connection URL is for no tenant that is connected: an update URL names its tenant.
				tenantId: null,
				// The console asks for a URL that gives access to nobody.
				people: [],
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

		it("refuses what asks for no connection, and records the refusals under the person's name, those that say the same once: no role, no bridge, a bridge that takes no tenant, a home tenant it has", async () => {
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
			// Ivan's two refusals of a body that asks for no connection say the same to the trace.
			expect(await outcomes('initech', IVAN)).toEqual([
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
			// Initech's URL is still pending, and the refusals are recorded by their outcome: a URL that is
			// another organization's says the same to the trace as one that is nobody's, which it holds once,
			// then the refusal of the URL revoked already, and the revocation that made it so.
			const initech = await ivan.call('GET', '/organizations/initech/tenants');
			expect(initech.body).toMatchObject({
				connections: expect.arrayContaining([expect.objectContaining({ id: otherId })]) as unknown[]
			});
			const outcomes = (await readTrace('acme'))
				.filter(({ action }) => action === 'connection.revoke')
				.map(({ outcome }) => outcome);
			expect(outcomes.slice(0, 4)).toEqual(['not found', 'not found', 'revoked', 'done']);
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

	describe('correcting a tenant by hand', () => {
		const correct = (id: string, body: unknown) =>
			olga.call('PUT', `/organizations/acme/tenants/${id}`, body);
		const readPartners = async (): Promise<unknown> =>
			(
				(await olga.call('GET', '/organizations/acme/tenants')).body as {
					tenants: { partners: unknown };
				}
			).tenants.partners;

		it('changes the name and the email domains of a tenant, as the organization admin, and records it under their name', async () => {
			const answer = await correct(FABRIKAM.id, {
				name: '  Fabrikam SA ',
				emailDomains: ['Fabrikam.FR', 'fabrikam.test', 'fabrikam.fr']
			});

			const corrected = {
				id: FABRIKAM.id,
				name: 'Fabrikam SA',
				emailDomains: ['fabrikam.fr', 'fabrikam.test']
			};
			expect(answer).toMatchObject({
				status: 200,
				body: {
					progress: 'waiting',
					tenants: { home: null, partners: [corrected, NORTHWIND_TRADERS] }
				}
			});
			// A correction leaves nothing in the tenant: it tells nothing of what stays.
			expect(answer.body).not.toHaveProperty('staysInTenant');
			expect(await readPartners()).toEqual(
				[corrected, NORTHWIND_TRADERS].map((tenant) => ({ ...tenant, setup: 'byHand' }))
			);
			const record = await waitForPersonChange('acme', 'tenants.set');
			expect(record).toMatchObject({
				action: 'tenants.set',
				outcome: 'done',
				organizationId: 'acme',
				author: { kind: 'person', subject: OLGA.email, email: OLGA.email },
				targets: [
					{ kind: 'bridge', id: acmeBridgeId, change: 'changed' },
					{ kind: 'tenant', id: FABRIKAM.id, change: 'changed' }
				]
			});
		});

		it('refuses a value the bridge would refuse, and a tenant the bridge does not hold, by a code for each problem, and changes nothing', async () => {
			const before = await readPartners();

			const noName = await correct(FABRIKAM.id, { name: '   ', emailDomains: ['fabrikam.fr'] });
			const noDomain = await correct(FABRIKAM.id, { name: 'Fabrikam SA', emailDomains: [] });
			const badDomain = await correct(FABRIKAM.id, {
				name: 'Fabrikam SA',
				emailDomains: ['fabrikam.fr', 'not a domain']
			});
			const both = await correct(FABRIKAM.id, { name: '', emailDomains: [] });
			const namesake = await correct(FABRIKAM.id, {
				name: 'NORTHWIND traders',
				emailDomains: ['fabrikam.fr']
			});
			const notAShape = await correct(FABRIKAM.id, { name: 'Fabrikam SA' });
			const extraKey = await correct(FABRIKAM.id, {
				name: 'Fabrikam SA',
				emailDomains: ['fabrikam.fr'],
				id: randomUUID()
			});
			const unknown = await correct(randomUUID(), {
				name: 'Nobody',
				emailDomains: ['nobody.test']
			});
			const notAnId = await correct('not-an-id', { name: 'Nobody', emailDomains: ['nobody.test'] });
			const noBridge = await gina.call('PUT', `/organizations/globex/tenants/${randomUUID()}`, {
				name: 'Nobody',
				emailDomains: ['nobody.test']
			});

			expect(noName).toMatchObject({
				status: 400,
				body: { error: 'invalid', issues: [{ field: 'name', problem: 'empty' }] }
			});
			expect(noDomain).toMatchObject({
				status: 400,
				body: { error: 'invalid', issues: [{ field: 'emailDomains', problem: 'none' }] }
			});
			expect(badDomain).toMatchObject({
				status: 400,
				body: { error: 'invalid', issues: [{ field: 'emailDomains', problem: 'not a domain' }] }
			});
			expect(both).toMatchObject({
				status: 400,
				body: {
					error: 'invalid',
					issues: [
						{ field: 'name', problem: 'empty' },
						{ field: 'emailDomains', problem: 'none' }
					]
				}
			});
			expect(namesake).toMatchObject({
				status: 400,
				body: { error: 'invalid', issues: [{ field: 'name', problem: 'taken' }] }
			});
			expect(notAShape).toMatchObject({ status: 400, body: { error: 'invalid', issues: [] } });
			expect(extraKey).toMatchObject({ status: 400, body: { error: 'invalid', issues: [] } });
			expect(unknown).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(notAnId).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(noBridge).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(await readPartners()).toEqual(before);
			// The refusals are recorded under the person's name, by the word the API answers them with: the
			// seven of a correction that the bridge would refuse say the same to the trace, which holds one,
			// and a tenant that the bridge does not hold, and a text that is no id, are two others.
			const records = (await readTrace('acme')).filter(({ action }) => action === 'tenants.set');
			expect(records.slice(0, 3).map(({ outcome }) => outcome)).toEqual([
				'not found',
				'not found',
				'invalid'
			]);
		});

		it("is the scope's: an admin of another organization corrects nothing", async () => {
			const before = await readPartners();

			const asOtherAdmin = await gina.call('PUT', `/organizations/acme/tenants/${FABRIKAM.id}`, {
				name: 'Hijacked',
				emailDomains: ['hijacked.test']
			});

			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			expect(await readPartners()).toEqual(before);
		});
	});

	describe('disconnecting a tenant', () => {
		const disconnect = (session: ConsoleSession, organizationId: string, tenantId: string) =>
			session.call('DELETE', `/organizations/${organizationId}/tenants/${tenantId}`);

		it("takes a partner tenant out of the bridge's tenants, as the organization admin, tells what stays in it, and records it under their name", async () => {
			// Three guest accounts that a session made in the tenant: the disconnection leaves them, and says so.
			for (const uid of ['mia', 'noah', 'olive']) {
				await saveAssignedAccount(
					platform.databaseUrl,
					acmeBridgeId,
					NORTHWIND_TRADERS.id,
					{ matrixUserId: `@${uid}:acme.example.com`, address: `${uid}@elsewhere.example.com` },
					{ isCreated: true }
				);
			}

			const answer = await disconnect(olga, 'acme', NORTHWIND_TRADERS.id);

			expect(answer).toMatchObject({
				status: 200,
				body: {
					progress: 'waiting',
					tenants: { home: null, partners: [{ id: FABRIKAM.id }] },
					staysInTenant: [{ kind: 'app' }, { kind: 'guest accounts', count: 3 }]
				}
			});
			expect(JSON.stringify(answer.body)).not.toContain('elsewhere.example.com');
			const read = await olga.call('GET', '/organizations/acme/tenants');
			expect(read.body).toMatchObject({
				bridge: { state: WAITING },
				tenants: { home: null, partners: [{ id: FABRIKAM.id }] }
			});
			const record = await waitForValue(
				async () =>
					(await readTrace('acme')).find(
						({ action, author, targets }) =>
							action === 'tenants.set' &&
							author.kind === 'person' &&
							targets.some(({ id, change }) => id === NORTHWIND_TRADERS.id && change === 'removed')
					) ?? null,
				'the trace to tell the disconnection'
			);
			expect(record).toMatchObject({
				outcome: 'done',
				organizationId: 'acme',
				author: { kind: 'person', subject: OLGA.email, email: OLGA.email },
				targets: [
					{ kind: 'bridge', id: acmeBridgeId, change: 'changed' },
					{ kind: 'tenant', id: NORTHWIND_TRADERS.id, change: 'removed' }
				]
			});
		});

		it('refuses a tenant the bridge does not hold, or one of another organization, and records the refusal', async () => {
			// A platform admin disconnects the tenant that is gone: Olga met the same refusals in the tests
			// above, which the trace holds once.
			const again = await disconnect(ada, 'acme', NORTHWIND_TRADERS.id);
			const unknown = await disconnect(olga, 'acme', randomUUID());
			const notAnId = await disconnect(olga, 'acme', 'not-an-id');
			const ofAnotherOrganization = await disconnect(ivan, 'initech', FABRIKAM.id);
			const noBridge = await disconnect(gina, 'globex', FABRIKAM.id);

			for (const answer of [again, unknown, notAnId, ofAnotherOrganization, noBridge]) {
				expect(answer).toMatchObject({ status: 404, body: { error: 'not found' } });
			}
			const [refused] = (await readTrace('acme')).filter(({ action }) => action === 'tenants.set');
			expect(refused).toMatchObject({
				outcome: 'not found',
				author: { kind: 'person', email: ADA.email },
				targets: [
					{ kind: 'bridge', id: acmeBridgeId, change: null },
					{ kind: 'tenant', id: NORTHWIND_TRADERS.id, change: null }
				]
			});
			const read = await olga.call('GET', '/organizations/acme/tenants');
			expect(read.body).toMatchObject({ tenants: { partners: [{ id: FABRIKAM.id }] } });
		});

		it("is the scope's: an admin of another organization disconnects nothing", async () => {
			const asOtherAdmin = await disconnect(gina, 'acme', FABRIKAM.id);

			expect(asOtherAdmin).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			const read = await olga.call('GET', '/organizations/acme/tenants');
			expect(read.body).toMatchObject({ tenants: { partners: [{ id: FABRIKAM.id }] } });
		});

		it('takes the home tenant of a bridge that waits with it saved and failed to start, which then waits for a home tenant again', async () => {
			const answer = await disconnect(ugo, 'umbrella', UMBRELLA_HOME.id);

			// A home tenant holds no account that a setup made: only the app stays, and a correction tells nothing.
			expect(answer).toMatchObject({
				status: 200,
				body: {
					progress: 'waiting',
					tenants: { home: null, partners: [] },
					staysInTenant: [{ kind: 'app' }]
				}
			});
			// The bridge's turn goes on after the answer: it takes away what the start left registered, and
			// the step that failed no longer does.
			const read = await waitForValue(async () => {
				const tenants = (await ugo.call('GET', '/organizations/umbrella/tenants')).body as {
					bridge: { state: string; failedStep: string | null };
				};
				return tenants.bridge.failedStep === null ? tenants : null;
			}, 'the bridge to wait for a home tenant again');
			expect(read).toMatchObject({
				bridge: { state: WAITING, failedStep: null },
				tenants: { home: null, partners: [] }
			});
			// Its home tenant can be asked for again.
			const asked = await ugo.call('POST', '/organizations/umbrella/connections', { role: 'home' });
			expect(asked.status).toBe(201);
		});
	});
});
