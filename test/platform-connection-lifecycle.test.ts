import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { hashToken, makeRandomToken } from '../src/infra/crypto.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { visit } from './harness/browser.js';
import {
	answerConsent,
	connectAs,
	followToPlatform,
	signInAs,
	startConsent
} from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { waitForValue } from './harness/wait.js';

// A bridge that waits for its home tenant takes a partner tenant's connection with no process to
// restart, which keeps these tests short: its URLs live the same life as a running bridge's.
const WAITING_ORGANIZATION = 'org-lifecycle-waiting';
const SHORT_LIFETIME_ORGANIZATION = 'org-lifecycle-short';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const SHORT_LIFETIME_SECONDS = 6;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
// An id that is a bridge's in form, which no bridge of these tests has.
const UNKNOWN_BRIDGE_ID = 'fedcba987654';

// Tenants of Microsoft, each with an administrator, whose organization Graph reads.
const NORTHWIND = {
	id: randomUUID(),
	name: 'Northwind SA',
	verifiedDomains: ['northwind.test'],
	admin: 'admin@northwind.test'
};
const ALPINE = {
	id: randomUUID(),
	name: 'Alpine Ski House',
	verifiedDomains: ['alpine.test'],
	admin: 'admin@alpine.test'
};

// What the admin API tells of a connection URL it gives.
interface AskedConnection {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: string;
	readonly url: string;
	readonly expiresAt: string;
}

// A record of the trace, as the admin API tells it.
interface TraceRecord {
	readonly author: { readonly kind: string };
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
}

describe('the life of a connection URL', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	// A platform whose connection URLs serve for a few seconds only, for the tests that wait for one
	// to expire.
	let shortLived: RunningPlatform;
	let waitingId = '';
	let shortLivedId = '';

	const createWaitingBridge = async (
		target: RunningPlatform,
		organizationId: string
	): Promise<string> => {
		const created = await target.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		return (created.body as { id: string }).id;
	};
	const ask = (target: RunningPlatform, bridgeId: string, role: string) =>
		target.callApi('POST', `/bridges/${bridgeId}/connections`, { role });
	// A URL for a tenant to connect, whose token joins the canaries: no log line may hold it.
	const askUrl = async (
		target: RunningPlatform,
		bridgeId: string,
		role: 'home' | 'partner' = 'partner'
	): Promise<AskedConnection> => {
		const asked = await ask(target, bridgeId, role);
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const connection = asked.body as AskedConnection;
		target.logGuard.addCanary(new URL(connection.url).pathname.split('/').at(-1) ?? '');
		return connection;
	};
	const revoke = (target: RunningPlatform, bridgeId: string, connectionId: string) =>
		target.callApi('DELETE', `/bridges/${bridgeId}/connections/${connectionId}`);
	const listIds = async (target: RunningPlatform, bridgeId: string): Promise<string[]> =>
		(
			(await target.callApi('GET', `/bridges/${bridgeId}/connections`)).body as {
				connections: { id: string }[];
			}
		).connections.map(({ id }) => id);
	const readTenants = async (target: RunningPlatform, bridgeId: string): Promise<unknown> =>
		((await target.callApi('GET', `/bridges/${bridgeId}`)).body as { tenants: unknown }).tenants;
	const waitUntilAfter = (isoTime: string): Promise<void> =>
		sleep(Math.max(0, Date.parse(isoTime) - Date.now()) + 250);
	// A bridge whose creation failed at its registrations stays `creating`: the control plane deploys
	// no Twake Chat for the organization.
	const createCreatingBridge = async (organizationId: string): Promise<string> => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL,
			tenants: { home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] } }
		});
		if (created.status !== 502) throw new Error(`The creation answered ${created.status}`);
		return (created.body as { bridge: { id: string } }).bridge.id;
	};
	// The records of the trace for an action, the oldest first.
	const readRecords = async (target: RunningPlatform, action: string): Promise<TraceRecord[]> => {
		const page = await target.callApi('GET', '/trace?limit=200');
		return (page.body as { records: TraceRecord[] }).records
			.filter((record) => record.action === action)
			.reverse();
	};
	const seedPersonsConnection = async (
		bridgeId: string,
		token: string,
		person: { readonly subject: string; readonly email: string }
	): Promise<void> => {
		const sql = postgres(platform.databaseUrl, { max: 1, onnotice: () => undefined });
		try {
			await sql`
				insert into platform.connections
					(bridge_id, role, token_hash, expires_at, author_kind, author_subject, author_email)
				values
					(${bridgeId}, 'partner', ${hashToken(token)}, ${new Date(Date.now() + 3_600_000)},
					 'person', ${person.subject}, ${person.email})`;
		} finally {
			await sql.end({ timeout: 5 });
		}
	};

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(new Map());
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		shortLived = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				...microsoft.platformSettings,
				PLATFORM_CONNECTION_URL_LIFETIME_SECONDS: String(SHORT_LIFETIME_SECONDS)
			}
		});
		for (const started of [platform, shortLived]) {
			started.logGuard.addCanary(microsoft.clientSecret);
			// The platform's app registration lists the redirect URIs of the connection, as its script adds.
			await microsoft.control.registerRedirectUri(makeConsentRedirectUri(started.publicUrl));
			await microsoft.control.registerRedirectUri(makeSignInRedirectUri(started.publicUrl));
		}
		for (const tenant of [NORTHWIND, ALPINE]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
		}
		waitingId = await createWaitingBridge(platform, WAITING_ORGANIZATION);
		shortLivedId = await createWaitingBridge(shortLived, SHORT_LIFETIME_ORGANIZATION);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
		expect(shortLived.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = [...((await platform?.stop()) ?? []), ...((await shortLived?.stop()) ?? [])];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('lists the URLs of a bridge that are still pending, oldest first, with their role and expiry and never the URL, from the API and from the command line', async () => {
		const listedId = await createWaitingBridge(platform, 'org-lifecycle-listed');
		const otherId = await createWaitingBridge(platform, 'org-lifecycle-other');
		const partner = (await ask(platform, listedId, 'partner')).body as AskedConnection;
		const home = (await ask(platform, listedId, 'home')).body as AskedConnection;
		await ask(platform, otherId, 'partner');
		const tokens = [partner, home].map(({ url }) => new URL(url).pathname.split('/').at(-1) ?? '');
		for (const token of tokens) platform.logGuard.addCanary(token);

		const listed = await platform.callApi('GET', `/bridges/${listedId}/connections`);
		const printed = JSON.parse(
			await platform.runCli(['bridges', 'connection-urls', listedId])
		) as unknown;

		expect(listed.status).toBe(200);
		expect(listed.body).toEqual({
			connections: [partner, home].map(({ id, role, expiresAt }) => ({
				id,
				bridgeId: listedId,
				role,
				createdAt: expect.any(String) as string,
				expiresAt
			}))
		});
		expect(printed).toEqual(listed.body);
		for (const token of tokens) expect(JSON.stringify(listed.body)).not.toContain(token);
		expect(await platform.callApi('GET', '/bridges/0123456789ab/connections')).toEqual({
			status: 404,
			body: { error: 'not found' }
		});
		expect(
			(await platform.callApi('GET', `/bridges/${listedId}/connections`, undefined, {})).status
		).toBe(401);
	});

	it('revokes a pending URL, which then says so in the browser’s language and connects nothing, from the API and from the command line', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-revoked');
		const otherId = await createWaitingBridge(platform, 'org-lifecycle-revoked-other');
		const byApi = await askUrl(platform, bridgeId);
		const byCommandLine = await askUrl(platform, bridgeId, 'home');
		const kept = await askUrl(platform, bridgeId);
		const foreign = await askUrl(platform, otherId);
		expect((await visit(byApi.url)).status).toBe(200);

		const answer = await revoke(platform, bridgeId, byApi.id);
		const printed = JSON.parse(
			await platform.runCli(['bridges', 'revoke-connection-url', bridgeId, byCommandLine.id])
		) as unknown;

		expect(answer).toMatchObject({
			status: 200,
			body: {
				id: byApi.id,
				bridgeId,
				role: 'partner',
				expiresAt: byApi.expiresAt,
				revokedAt: expect.any(String) as string
			}
		});
		expect(printed).toMatchObject({ id: byCommandLine.id, bridgeId, role: 'home' });
		expect(await listIds(platform, bridgeId)).toEqual([kept.id]);
		for (const revoked of [byApi, byCommandLine]) {
			const inFrench = await visit(revoked.url);
			const inEnglish = await visit(revoked.url, { 'accept-language': 'en' });
			const atConsent = await startConsent(revoked.url);

			expect(inFrench.status).toBe(410);
			expect(inFrench.html).toContain('URL de connexion révoquée');
			expect(inEnglish.status).toBe(410);
			expect(inEnglish.html).toContain('Connection URL revoked');
			expect(atConsent.status).toBe(410);
			expect(atConsent.location).toBeNull();
		}
		// The other URLs serve as they did, the bridge's own and the other bridge's.
		expect((await visit(kept.url)).status).toBe(200);
		expect((await visit(foreign.url)).status).toBe(200);
		expect(await readTenants(platform, bridgeId)).toEqual({ partners: [] });
	});

	it('answers a revocation that cannot be made with the reason the page gives, or with not found for a URL the bridge has not', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-refused');
		const otherId = await createWaitingBridge(platform, 'org-lifecycle-refused-other');
		const revoked = await askUrl(platform, bridgeId);
		const used = await askUrl(platform, bridgeId);
		const foreign = await askUrl(platform, otherId);
		await revoke(platform, bridgeId, revoked.id);
		expect((await connectAs(used.url, NORTHWIND.admin)).status).toBe(200);
		const expiring = await askUrl(shortLived, shortLivedId);
		await waitUntilAfter(expiring.expiresAt);

		const answers = [
			await revoke(platform, bridgeId, revoked.id),
			await revoke(platform, bridgeId, used.id),
			await revoke(shortLived, shortLivedId, expiring.id),
			await revoke(platform, bridgeId, foreign.id),
			await revoke(platform, bridgeId, randomUUID()),
			await revoke(platform, bridgeId, 'not-an-id'),
			await revoke(platform, '0123456789ab', revoked.id),
			await platform.callApi(
				'DELETE',
				`/bridges/${bridgeId}/connections/${revoked.id}`,
				undefined,
				{}
			)
		];
		const withoutId = await platform.runCliToItsEnd(['bridges', 'revoke-connection-url', bridgeId]);

		expect(answers).toEqual([
			{ status: 409, body: { error: 'revoked' } },
			{ status: 409, body: { error: 'used' } },
			{ status: 409, body: { error: 'expired' } },
			{ status: 404, body: { error: 'not found' } },
			{ status: 404, body: { error: 'not found' } },
			{ status: 404, body: { error: 'not found' } },
			{ status: 404, body: { error: 'not found' } },
			{ status: 401, body: { error: 'unauthorized' } }
		]);
		expect(withoutId.exitCode).toBe(1);
		expect(withoutId.stderr.join('\n')).toMatch(
			/revoke-connection-url <bridge id> <connection id>/
		);
		// The URL that connected a tenant is not pending any more, and the other bridge's still is.
		expect(await listIds(platform, bridgeId)).toEqual([]);
		expect(await listIds(platform, otherId)).toEqual([foreign.id]);
	});

	it('connects nothing when the URL is revoked while the platform reads the tenant’s organization, and says it was revoked', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-reading');
		const reading = await askUrl(platform, bridgeId);
		const before = await readTenants(platform, bridgeId);
		// Graph holds its answer until the revocation is made: the platform has checked the URL by then.
		microsoft.beforeNextOrganization(async () => {
			expect((await revoke(platform, bridgeId, reading.id)).status).toBe(200);
		});

		const page = await connectAs(reading.url, ALPINE.admin);

		expect(page.status).toBe(410);
		expect(page.html).toContain('URL de connexion révoquée');
		expect(await readTenants(platform, bridgeId)).toEqual(before);
		expect(await listIds(platform, bridgeId)).toEqual([]);
	});

	it('ends a connection under way once its URL is revoked: Microsoft’s next answer, to the consent or to the sign-in, ends on the page that says so', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-under-way');
		const atConsent = await askUrl(platform, bridgeId);
		const atSignIn = await askUrl(platform, bridgeId);
		const consentAnswered = await answerConsent(await startConsent(atConsent.url), ALPINE.admin);
		const signInAsked = await followToPlatform(
			await answerConsent(await startConsent(atSignIn.url), ALPINE.admin)
		);
		const signInAnswered = await signInAs(signInAsked, ALPINE.admin);

		await revoke(platform, bridgeId, atConsent.id);
		await revoke(platform, bridgeId, atSignIn.id);
		const consentRefused = await followToPlatform(consentAnswered, { 'accept-language': 'en' });
		const signInRefused = await followToPlatform(signInAnswered, { 'accept-language': 'en' });

		for (const refused of [consentRefused, signInRefused]) {
			expect(refused.status).toBe(410);
			expect(refused.html).toContain('Connection URL revoked');
		}
		expect(await readTenants(platform, bridgeId)).toEqual({ partners: [] });
		expect(await listIds(platform, bridgeId)).toEqual([]);
	});

	it('records each ask of a URL in the trace, and each refusal, by ids alone, under the command line', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-asks');
		const creatingId = await createCreatingBridge('org-lifecycle-creating');
		const savedHomeId = await createWaitingBridge(platform, 'org-lifecycle-home-saved');
		// The control plane deploys no Twake Chat for the organization: the home tenant is saved, the
		// bridge waits with it and is registered nowhere.
		const saved = await platform.callApi('PUT', `/bridges/${savedHomeId}/tenants`, {
			home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
			partners: []
		});
		expect(saved.status).toBe(502);

		const partner = await askUrl(platform, bridgeId, 'partner');
		const printed = JSON.parse(
			await platform.runCli(['bridges', 'connection-url', bridgeId, '--role', 'home'])
		) as AskedConnection;
		const refused = [
			await ask(platform, bridgeId, 'guest'),
			await ask(platform, '0123456789ab', 'partner'),
			await ask(platform, creatingId, 'partner'),
			await ask(platform, savedHomeId, 'home')
		];

		expect(refused.map(({ status }) => status)).toEqual([400, 404, 409, 409]);
		const bridges = [bridgeId, '0123456789ab', creatingId, savedHomeId];
		const records = (await readRecords(platform, 'connection.ask')).filter(({ targets }) =>
			targets.some(({ kind, id }) => kind === 'bridge' && bridges.includes(id))
		);
		const bridgeTarget = (id: string) => ({ kind: 'bridge', id, change: null });
		expect(
			records.map(({ organizationId, outcome, targets }) => ({ organizationId, outcome, targets }))
		).toEqual([
			{
				organizationId: 'org-lifecycle-asks',
				outcome: 'done',
				targets: [bridgeTarget(bridgeId), { kind: 'connection', id: partner.id, change: 'added' }]
			},
			{
				organizationId: 'org-lifecycle-asks',
				outcome: 'done',
				targets: [bridgeTarget(bridgeId), { kind: 'connection', id: printed.id, change: 'added' }]
			},
			{
				organizationId: 'org-lifecycle-asks',
				outcome: 'invalid',
				targets: [bridgeTarget(bridgeId)]
			},
			{ organizationId: null, outcome: 'not found', targets: [bridgeTarget('0123456789ab')] },
			{
				organizationId: 'org-lifecycle-creating',
				outcome: 'not running',
				targets: [bridgeTarget(creatingId)]
			},
			{
				organizationId: 'org-lifecycle-home-saved',
				outcome: 'home tenant exists',
				targets: [bridgeTarget(savedHomeId)]
			}
		]);
		expect(records.map(({ author }) => author)).toEqual(
			records.map(() => ({ kind: 'command-line' }))
		);
		// A record holds ids: not the URL, nor its token.
		const told = JSON.stringify(records);
		for (const { url } of [partner, printed]) {
			expect(told).not.toContain(new URL(url).pathname.split('/').at(-1) ?? '');
		}
		expect(told).not.toMatch(/https?:/);
	});

	it('records each revocation of a URL in the trace, and each refusal, by ids alone, under the command line', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-revocations');
		const revoked = await askUrl(platform, bridgeId);
		const used = await askUrl(platform, bridgeId);
		const expiring = await askUrl(shortLived, shortLivedId);
		expect((await connectAs(used.url, NORTHWIND.admin)).status).toBe(200);
		await waitUntilAfter(expiring.expiresAt);
		const unknownId = randomUUID();

		const answers = [
			// An id typed in capitals names the URL all the same, and the record holds the id's own form.
			await revoke(platform, bridgeId, revoked.id.toUpperCase()),
			await revoke(platform, bridgeId, revoked.id),
			await revoke(platform, bridgeId, used.id),
			await revoke(shortLived, shortLivedId, expiring.id),
			await revoke(platform, bridgeId, unknownId),
			await revoke(platform, bridgeId, 'not-an-id'),
			await revoke(platform, UNKNOWN_BRIDGE_ID, revoked.id)
		];

		expect(answers.map(({ status }) => status)).toEqual([200, 409, 409, 409, 404, 404, 404]);
		const bridges = [bridgeId, UNKNOWN_BRIDGE_ID];
		const records = [
			...(await readRecords(platform, 'connection.revoke')).filter(({ targets }) =>
				targets.some(({ kind, id }) => kind === 'bridge' && bridges.includes(id))
			),
			...(await readRecords(shortLived, 'connection.revoke')).filter(({ targets }) =>
				targets.some(({ kind, id }) => kind === 'connection' && id === expiring.id)
			)
		];
		const bridgeTarget = (id: string) => ({ kind: 'bridge', id, change: null });
		const connectionTarget = (id: string, change: string | null) => ({
			kind: 'connection',
			id,
			change
		});
		expect(
			records.map(({ organizationId, outcome, targets }) => ({ organizationId, outcome, targets }))
		).toEqual([
			{
				organizationId: 'org-lifecycle-revocations',
				outcome: 'done',
				targets: [bridgeTarget(bridgeId), connectionTarget(revoked.id, 'removed')]
			},
			{
				organizationId: 'org-lifecycle-revocations',
				outcome: 'revoked',
				targets: [bridgeTarget(bridgeId), connectionTarget(revoked.id, null)]
			},
			{
				organizationId: 'org-lifecycle-revocations',
				outcome: 'used',
				targets: [bridgeTarget(bridgeId), connectionTarget(used.id, null)]
			},
			{
				organizationId: 'org-lifecycle-revocations',
				outcome: 'not found',
				targets: [bridgeTarget(bridgeId), connectionTarget(unknownId, null)]
			},
			// What a request names that is no id is not in the record.
			{
				organizationId: 'org-lifecycle-revocations',
				outcome: 'not found',
				targets: [bridgeTarget(bridgeId)]
			},
			{
				organizationId: null,
				outcome: 'not found',
				targets: [bridgeTarget(UNKNOWN_BRIDGE_ID), connectionTarget(revoked.id, null)]
			},
			{
				organizationId: 'org-lifecycle-short',
				outcome: 'expired',
				targets: [bridgeTarget(shortLivedId), connectionTarget(expiring.id, null)]
			}
		]);
		expect(records.map(({ author }) => author)).toEqual(
			records.map(() => ({ kind: 'command-line' }))
		);
		const told = JSON.stringify(records);
		for (const { url } of [revoked, used, expiring]) {
			expect(told).not.toContain(new URL(url).pathname.split('/').at(-1) ?? '');
		}
		expect(told).not.toMatch(/https?:/);
	});

	it('records the use of a URL under the person who asked for it, as the console will ask', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-person');
		const token = makeRandomToken();
		platform.logGuard.addCanary(token);
		// Only the console asks as a person, and it comes later: the row is what its ask will write.
		await seedPersonsConnection(bridgeId, token, {
			subject: 'sso-subject-1',
			email: 'admin@sponsor.test'
		});

		const connected = await connectAs(`${platform.publicUrl}/connect/${token}`, NORTHWIND.admin);
		const [use] = await waitForValue(async () => {
			const found = (await readRecords(platform, 'connection.use')).filter(({ targets }) =>
				targets.some(({ kind, id }) => kind === 'bridge' && id === bridgeId)
			);
			return found.length > 0 ? found : null;
		}, 'the trace to tell the use');

		expect(connected.status).toBe(200);
		expect(use).toMatchObject({
			author: { kind: 'person', subject: 'sso-subject-1', email: 'admin@sponsor.test' },
			outcome: 'done'
		});
	});

	it('serves a URL for seven days unless the platform is set to another time, and refuses a time that is no number of seconds', async () => {
		const before = Date.now();
		const byDefault = await ask(platform, waitingId, 'partner');
		const shortBefore = Date.now();
		const short = await ask(shortLived, shortLivedId, 'partner');
		const shortAfter = Date.now();

		expect(byDefault.status).toBe(201);
		const defaultExpiry = Date.parse((byDefault.body as AskedConnection).expiresAt);
		expect(defaultExpiry).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS);
		expect(defaultExpiry).toBeLessThanOrEqual(Date.now() + SEVEN_DAYS_MS);
		expect(short.status).toBe(201);
		const shortExpiry = Date.parse((short.body as AskedConnection).expiresAt);
		expect(shortExpiry).toBeGreaterThanOrEqual(shortBefore + SHORT_LIFETIME_SECONDS * 1000);
		expect(shortExpiry).toBeLessThanOrEqual(shortAfter + SHORT_LIFETIME_SECONDS * 1000);
		for (const lifetime of ['a week', '0', '1.5', '-60']) {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, {
					settings: {
						...microsoft.platformSettings,
						PLATFORM_CONNECTION_URL_LIFETIME_SECONDS: lifetime
					}
				})
			).rejects.toThrow(/PLATFORM_CONNECTION_URL_LIFETIME_SECONDS/);
		}
	});
});
