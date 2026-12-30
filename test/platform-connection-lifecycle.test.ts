import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { hashToken, makeRandomToken } from '../src/infra/crypto.js';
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
// Another tenant whose organization has Northwind's name, as another company may.
const NAMESAKE = {
	id: randomUUID(),
	name: 'northwind sa',
	verifiedDomains: ['namesake.test'],
	admin: 'admin@namesake.test'
};
// A tenant whose organization lists no verified domain, as the bridge takes no tenant without one.
const BARE = {
	id: randomUUID(),
	name: 'Bare Tenant',
	verifiedDomains: [] as string[],
	admin: 'admin@bare.test'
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
		const { id } = created.body as { id: string };
		await signAgreement(target, id);
		return id;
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
	const readTitle = (page: Page): string => /<h1>([^<]*)<\/h1>/.exec(page.html)?.[1] ?? '';
	// What a connection that failed leaves: the records of the trace about its URL, and the reason the
	// list of pending URLs gives for it, if the URL is pending.
	const observe = async (
		target: RunningPlatform,
		bridgeId: string,
		connection: AskedConnection
	): Promise<{ records: TraceRecord[]; failure: string | null }> => {
		const records = (await readRecords(target, 'connection.use')).filter(({ targets }) =>
			targets.some(({ kind, id }) => kind === 'connection' && id === connection.id)
		);
		// A bridge that is gone lists nothing.
		const listed = (await target.callApi('GET', `/bridges/${bridgeId}/connections`)).body as {
			connections?: { id: string; failure: { reason: string; at: string } | null }[];
		};
		return {
			records,
			failure: listed.connections?.find(({ id }) => id === connection.id)?.failure?.reason ?? null
		};
	};
	// The record of a use that failed at a step, by ids: the bridge, the tenant if the platform knew it,
	// and the URL, none of them changed.
	const failedUse = (
		organizationId: string,
		bridgeId: string,
		connection: AskedConnection,
		step: string,
		reason: string,
		tenantId: string | null = null
	): object => ({
		author: { kind: 'command-line' },
		organizationId,
		action: 'connection.use',
		outcome: 'failed',
		step,
		reason,
		targets: [
			{ kind: 'bridge', id: bridgeId, change: null },
			...(tenantId === null ? [] : [{ kind: 'tenant', id: tenantId, change: null }]),
			{ kind: 'connection', id: connection.id, change: null }
		]
	});
	const withRejectedClient = async <T>(work: () => Promise<T>): Promise<T> => {
		await microsoft.control.setClientRejected(true);
		try {
			return await work();
		} finally {
			await microsoft.control.setClientRejected(false);
		}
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
		for (const tenant of [NORTHWIND, ALPINE, NAMESAKE, BARE]) {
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
				tenantId: null,
				people: [],
				createdAt: expect.any(String) as string,
				expiresAt,
				failure: null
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

	it('ends a connection under way once its URL expires: Microsoft’s next answer, to the consent or to the sign-in, ends on the page that says so', async () => {
		const atConsent = await askUrl(shortLived, shortLivedId);
		const atSignIn = await askUrl(shortLived, shortLivedId);
		const before = await readTenants(shortLived, shortLivedId);
		const consentAnswered = await answerConsent(await startConsent(atConsent.url), ALPINE.admin);
		const signInAsked = await followToPlatform(
			await answerConsent(await startConsent(atSignIn.url), ALPINE.admin)
		);
		const signInAnswered = await signInAs(signInAsked, ALPINE.admin);
		await waitUntilAfter(atSignIn.expiresAt);

		const consentExpired = await followToPlatform(consentAnswered, { 'accept-language': 'en' });
		const signInExpired = await followToPlatform(signInAnswered, { 'accept-language': 'en' });

		for (const expired of [consentExpired, signInExpired]) {
			expect(expired.status).toBe(410);
			expect(expired.html).toContain('Connection URL expired');
		}
		expect(await readTenants(shortLived, shortLivedId)).toEqual(before);
		expect((await observe(shortLived, shortLivedId, atConsent)).records).toMatchObject([
			failedUse('org-lifecycle-short', shortLivedId, atConsent, 'consent', 'expired')
		]);
		expect((await observe(shortLived, shortLivedId, atSignIn)).records).toMatchObject([
			failedUse('org-lifecycle-short', shortLivedId, atSignIn, 'sign-in', 'expired', ALPINE.id)
		]);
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
		// The trace says at which step each stopped: the tenant that consented is known at the sign-in.
		expect((await observe(platform, bridgeId, atConsent)).records).toMatchObject([
			failedUse('org-lifecycle-under-way', bridgeId, atConsent, 'consent', 'revoked')
		]);
		expect((await observe(platform, bridgeId, atSignIn)).records).toMatchObject([
			failedUse('org-lifecycle-under-way', bridgeId, atSignIn, 'sign-in', 'revoked', ALPINE.id)
		]);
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

	it('says that no consent was given, tells why in the trace and in the list, and connects nothing, when the tenant admin declines the consent or Microsoft answers it with an error', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-consent');
		const declined = await askUrl(platform, bridgeId);
		const errored = await askUrl(platform, bridgeId);
		const before = await readTenants(platform, bridgeId);

		const declinedPage = await followToPlatform(
			await answerConsent(await startConsent(declined.url), ALPINE.admin, 'decline')
		);
		// Microsoft's own answer when it fails the consent: an error, with the state the platform gave.
		const state = (await startConsent(errored.url)).location?.searchParams.get('state') ?? '';
		const erroredPage = await visit(
			`${makeConsentRedirectUri(platform.publicUrl)}?${new URLSearchParams({
				error: 'server_error',
				error_description: 'Microsoft failed the consent',
				state
			}).toString()}`
		);

		for (const page of [declinedPage, erroredPage]) {
			expect(page.status).toBe(400);
			expect(readTitle(page)).toBe('Consentement non donné');
		}
		for (const connection of [declined, errored]) {
			const { records, failure } = await observe(platform, bridgeId, connection);
			expect(records).toMatchObject([
				failedUse('org-lifecycle-consent', bridgeId, connection, 'consent', 'consent refused')
			]);
			expect(failure).toBe('consent refused');
		}
		expect(await readTenants(platform, bridgeId)).toEqual(before);
	});

	it('says why a sign-in did not end, tells why in the trace and in the list, and connects nothing, when the tenant admin does not complete it, when Microsoft fails and when the platform’s credentials are rejected', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-sign-in');
		const cancelled = await askUrl(platform, bridgeId);
		const tokenFails = await askUrl(platform, bridgeId);
		const graphFails = await askUrl(platform, bridgeId);
		const rejected = await askUrl(platform, bridgeId);
		const before = await readTenants(platform, bridgeId);

		// The tenant admin cancels the sign-in: Microsoft sends the browser back with an error.
		const signInAsked = await followToPlatform(
			await answerConsent(await startConsent(cancelled.url), ALPINE.admin)
		);
		const cancelledPage = await visit(
			`${makeSignInRedirectUri(platform.publicUrl)}?${new URLSearchParams({
				error: 'access_denied',
				state: signInAsked.location?.searchParams.get('state') ?? ''
			}).toString()}`
		);
		microsoft.failNextRequestTo('token');
		const tokenPage = await connectAs(tokenFails.url, ALPINE.admin);
		microsoft.failNextRequestTo('organization');
		const graphPage = await connectAs(graphFails.url, ALPINE.admin);
		const rejectedPage = await withRejectedClient(() => connectAs(rejected.url, ALPINE.admin));

		expect([cancelledPage, tokenPage, graphPage, rejectedPage].map(readTitle)).toEqual([
			'Connexion interrompue',
			'Microsoft n’a pas donné votre tenant',
			'Microsoft n’a pas donné votre tenant',
			'Connexion impossible pour l’instant'
		]);
		expect([cancelledPage, tokenPage, graphPage, rejectedPage].map(({ status }) => status)).toEqual(
			[400, 502, 502, 500]
		);
		const reasons = [
			[cancelled, 'sign-in refused'],
			[tokenFails, 'microsoft unavailable'],
			[graphFails, 'microsoft unavailable'],
			[rejected, 'credentials rejected']
		] as const;
		for (const [connection, reason] of reasons) {
			const { records, failure } = await observe(platform, bridgeId, connection);
			expect(records).toMatchObject([
				failedUse('org-lifecycle-sign-in', bridgeId, connection, 'sign-in', reason, ALPINE.id)
			]);
			expect(failure).toBe(reason);
		}
		expect(await readTenants(platform, bridgeId)).toEqual(before);
	});

	it('refuses a tenant the bridge has, a tenant whose name another has, another tenant than the one that consented and a tenant with no domain, tells why in the trace and in the list, and leaves the tenants as they were', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-tenants');
		const connecting = await askUrl(platform, bridgeId);
		expect((await connectAs(connecting.url, NORTHWIND.admin)).status).toBe(200);
		const [already, namesake, other, bare] = [
			await askUrl(platform, bridgeId),
			await askUrl(platform, bridgeId),
			await askUrl(platform, bridgeId),
			await askUrl(platform, bridgeId)
		];
		const before = await readTenants(platform, bridgeId);

		const alreadyPage = await connectAs(already.url, NORTHWIND.admin);
		const namesakePage = await connectAs(namesake.url, NAMESAKE.admin);
		// The browser goes to another tenant's page than the one that consented, and signs in there.
		const consentedAlpine = await followToPlatform(
			await answerConsent(await startConsent(other.url), ALPINE.admin)
		);
		const otherPage = await followToPlatform(
			await signInAs(consentedAlpine, NORTHWIND.admin, NORTHWIND.id)
		);
		const barePage = await connectAs(bare.url, BARE.admin);

		expect([alreadyPage, namesakePage, otherPage, barePage].map(readTitle)).toEqual([
			'Tenant déjà connecté',
			'Nom déjà pris',
			'Autre tenant que celui qui a consenti',
			'Tenant illisible'
		]);
		expect([alreadyPage, namesakePage, otherPage, barePage].map(({ status }) => status)).toEqual([
			409, 409, 403, 502
		]);
		const failures = [
			[already, 'already connected', NORTHWIND.id],
			[namesake, 'name taken', NAMESAKE.id],
			// The tenant of the record is the one that consented.
			[other, 'other tenant', ALPINE.id],
			[bare, 'unusable organization', BARE.id]
		] as const;
		for (const [connection, reason, tenantId] of failures) {
			const { records, failure } = await observe(platform, bridgeId, connection);
			expect(records).toMatchObject([
				failedUse('org-lifecycle-tenants', bridgeId, connection, 'sign-in', reason, tenantId)
			]);
			expect(failure).toBe(reason);
		}
		expect(await readTenants(platform, bridgeId)).toEqual(before);
	});

	it('records an attempt through a URL that was used, revoked or expired, by the reason its page gives, and connects nothing', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-spent');
		const used = await askUrl(platform, bridgeId);
		const revoked = await askUrl(platform, bridgeId);
		const expiring = await askUrl(shortLived, shortLivedId);
		expect((await connectAs(used.url, NORTHWIND.admin)).status).toBe(200);
		await revoke(platform, bridgeId, revoked.id);
		await waitUntilAfter(expiring.expiresAt);
		const before = await readTenants(platform, bridgeId);

		const usedPage = await visit(used.url);
		const revokedPage = await startConsent(revoked.url);
		const expiredPage = await visit(expiring.url);

		expect([usedPage, revokedPage, expiredPage].map(readTitle)).toEqual([
			'URL de connexion déjà utilisée',
			'URL de connexion révoquée',
			'URL de connexion expirée'
		]);
		expect([usedPage, revokedPage, expiredPage].map(({ status }) => status)).toEqual([
			410, 410, 410
		]);
		const attempts = [
			[platform, bridgeId, used, 'org-lifecycle-spent', 'used'],
			[platform, bridgeId, revoked, 'org-lifecycle-spent', 'revoked'],
			[shortLived, shortLivedId, expiring, 'org-lifecycle-short', 'expired']
		] as const;
		for (const [target, bridge, connection, organization, reason] of attempts) {
			const { records } = await observe(target, bridge, connection);
			// The URL that connected a tenant has the record of that use first.
			expect(records.at(-1)).toMatchObject(
				failedUse(organization, bridge, connection, 'open', reason)
			);
		}
		expect(await readTenants(platform, bridgeId)).toEqual(before);
	});

	it('records a failure of a URL once while its page is asked again and again, and records another failure of it', async () => {
		const bridgeId = await createWaitingBridge(platform, 'org-lifecycle-repeated');
		const revoked = await askUrl(platform, bridgeId);
		const pending = await askUrl(platform, bridgeId);
		await revoke(platform, bridgeId, revoked.id);

		for (let attempt = 0; attempt < 3; attempt += 1) {
			expect((await visit(revoked.url)).status).toBe(410);
		}
		// A tenant admin who declines the consent twice, then does not complete the sign-in.
		for (let attempt = 0; attempt < 2; attempt += 1) {
			await followToPlatform(
				await answerConsent(await startConsent(pending.url), ALPINE.admin, 'decline')
			);
		}
		const signInAsked = await followToPlatform(
			await answerConsent(await startConsent(pending.url), ALPINE.admin)
		);
		await visit(
			`${makeSignInRedirectUri(platform.publicUrl)}?${new URLSearchParams({
				error: 'access_denied',
				state: signInAsked.location?.searchParams.get('state') ?? ''
			}).toString()}`
		);

		expect((await observe(platform, bridgeId, revoked)).records).toMatchObject([
			failedUse('org-lifecycle-repeated', bridgeId, revoked, 'open', 'revoked')
		]);
		const { records, failure } = await observe(platform, bridgeId, pending);
		expect(records).toMatchObject([
			failedUse('org-lifecycle-repeated', bridgeId, pending, 'consent', 'consent refused'),
			failedUse(
				'org-lifecycle-repeated',
				bridgeId,
				pending,
				'sign-in',
				'sign-in refused',
				ALPINE.id
			)
		]);
		expect(failure).toBe('sign-in refused');
	});

	it('refuses a URL for the home tenant once the bridge has one, and a URL of a bridge that is gone, by the reason its page gives, and records it', async () => {
		const homeId = await createWaitingBridge(platform, 'org-lifecycle-home-asked');
		const goneId = await createWaitingBridge(platform, 'org-lifecycle-gone');
		const home = await askUrl(platform, homeId, 'home');
		const gone = await askUrl(platform, goneId);
		// The bridge gets a home tenant by another way, which leaves it waiting: its registration fails.
		await platform.callApi('PUT', `/bridges/${homeId}/tenants`, {
			home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
			partners: []
		});
		expect((await platform.callApi('DELETE', `/bridges/${goneId}`)).status).toBe(200);

		const homePage = await visit(home.url);
		const gonePage = await visit(gone.url);

		expect([homePage, gonePage].map(readTitle)).toEqual([
			'Tenant d’accueil déjà connecté',
			'Connexion indisponible pour l’instant'
		]);
		expect([homePage, gonePage].map(({ status }) => status)).toEqual([409, 503]);
		const attempts = [
			[homeId, home, 'org-lifecycle-home-asked', 'home tenant exists'],
			[goneId, gone, 'org-lifecycle-gone', 'bridge unavailable']
		] as const;
		for (const [bridge, connection, organization, reason] of attempts) {
			const { records } = await observe(platform, bridge, connection);
			expect(records).toMatchObject([failedUse(organization, bridge, connection, 'open', reason)]);
		}
		// The URL that stays pending tells why it cannot connect.
		expect((await observe(platform, homeId, home)).failure).toBe('home tenant exists');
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

		const [connectionId] = await listIds(platform, bridgeId);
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
			outcome: 'done',
			// The use names the tenant it connected and the URL it consumed, by ids.
			targets: [
				{ kind: 'bridge', id: bridgeId, change: 'changed' },
				{ kind: 'tenant', id: NORTHWIND.id, change: 'added' },
				{ kind: 'connection', id: connectionId, change: 'removed' }
			]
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
