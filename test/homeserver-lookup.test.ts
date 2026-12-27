import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
	FORBIDDEN,
	makeStatusAlone,
	postToClientRoute,
	requestPreflight,
	type ClientAnswer,
	type ClientPost
} from './harness/client-routes.js';
import type { LogGuard } from './harness/log-guard.js';
import { fetchHomeserverLookupCount } from './harness/metrics.js';
import {
	listLogLines,
	startReadyService,
	TWAKE_CHAT_ORIGIN,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService,
	type TeamsTokenOptions
} from './harness/notification-service.js';
import {
	ageSignInCodes,
	countSignInCodes,
	dumpDatabase,
	removeTenantDuring
} from './harness/postgres.js';
import {
	makeTenantOf,
	startRegistryService,
	type RegistryService,
	type WrittenTenant
} from './harness/tenant-registry.js';
import { waitUntil } from './harness/wait.js';

const PATH = '/homeserver';

const REFUSAL = makeStatusAlone(401);
const TENANT_NOT_SERVED: ClientAnswer = {
	...makeStatusAlone(404),
	body: { error: 'tenant_not_served' }
};

const namedToTab = z.strictObject({
	base_url: z.string(),
	server_name: z.string(),
	sign_in_code: z.string().min(16)
});

// The bodies that are no request for a homeserver: of other fields, not JSON, longer than any
// token, or of another type.
const UNREADABLE_POSTS: readonly ClientPost[] = [
	{ body: '{"teams_token":42}' },
	{ body: '{"base_url":"https://matrix.elsewhere.example"}' },
	{ body: 'not json' },
	{ body: JSON.stringify({ teams_token: 'a'.repeat(17 * 1_024) }) },
	{ body: 'sign_in_code=a', contentType: 'application/x-www-form-urlencoded' }
];

// The route that tells the Twake Chat tab where a Teams colleague signs in (#496), for a tab that
// several organizations share: the tests play the tab, then the window in which they sign in.
describe('the homeserver lookup', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();
	const getLogGuard = (): LogGuard => services().logGuard;

	// Its sign-in codes are erased within a second of their end.
	const startService = (): Promise<RegistryService> =>
		startRegistryService(services(), homeserver(), {
			ACTIVITY_NOTIFICATION_RETENTION_SECONDS: '1'
		});

	const issueToken = async (
		service: RunningNotificationService,
		options: Omit<TeamsTokenOptions, 'teamsUserId'>
	): Promise<string> => {
		const teamsUserId = getLogGuard().addCanary(randomUUID());
		const token = await service.simulator.issueTeamsToken({ teamsUserId, ...options });
		return getLogGuard().addCanary(token);
	};

	// What the tab does at each start of a Teams colleague who is not signed in.
	const askAsTab = async (
		{ service }: Pick<RegistryService, 'service'>,
		tenantId: string
	): Promise<ClientAnswer> => {
		const teamsToken = await issueToken(service, { tenantId });
		return postToClientRoute(service, PATH, { body: JSON.stringify({ teams_token: teamsToken }) });
	};

	// What the window does with the code that the tab handed it.
	const askAsWindow = (
		{ service }: Pick<RegistryService, 'service'>,
		code: string
	): Promise<ClientAnswer> =>
		postToClientRoute(service, PATH, { body: JSON.stringify({ sign_in_code: code }) });

	const fetchCode = async (
		running: Pick<RegistryService, 'service'>,
		tenantId: string
	): Promise<string> => {
		const { body } = await askAsTab(running, tenantId);
		return getLogGuard().addCanary(namedToTab.parse(body).sign_in_code);
	};

	const makeNamed = ({ homeserverUrl, serverName }: WrittenTenant): ClientAnswer => ({
		...makeStatusAlone(200),
		body: { base_url: homeserverUrl, server_name: serverName }
	});

	it("names the homeserver of the Teams colleague's home tenant to the tab, with a code that names it again to the sign-in window, and keeps neither the token nor the code", async () => {
		const running = await startService();
		const { service, registry, databaseUrl } = running;
		const tenant = makeTenantOf(homeserver());
		const other = {
			tenantId: randomUUID(),
			serverName: 'sponsor.example',
			homeserverUrl: 'https://matrix.sponsor.example'
		};
		const secrets: string[] = [];
		for (const added of [tenant, other]) {
			await registry.add(added);
			const teamsToken = await issueToken(service, { tenantId: added.tenantId });

			const answer = await postToClientRoute(service, PATH, {
				body: JSON.stringify({ teams_token: teamsToken })
			});

			const { sign_in_code: code } = namedToTab.parse(answer.body);
			secrets.push(teamsToken, getLogGuard().addCanary(code));
			const named = makeNamed(added);
			expect(answer).toEqual({
				...named,
				body: { ...Object(named.body), sign_in_code: code }
			});
			// A window may be loaded again.
			expect(await askAsWindow(running, code)).toEqual(named);
			expect(await askAsWindow(running, code)).toEqual(named);
		}

		const dump = await dumpDatabase(databaseUrl);
		expect(secrets.filter((secret) => dump.includes(secret))).toEqual([]);
		expect(new Set(secrets).size).toBe(4);
		const requestId = expect.any(String);
		expect(listLogLines(service, 'homeserver named')).toEqual(
			[tenant, other].flatMap(({ tenantId }) =>
				['teams_token', 'sign_in_code', 'sign_in_code'].map((by) =>
					expect.objectContaining({ requestId, tenantId, by })
				)
			)
		);
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'named')).toBe(2);
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'named_by_code')).toBe(4);
	});

	it('refuses a sign-in code that is unknown or ten minutes old, with a status alone, and erases it once it no longer serves', async () => {
		const running = await startService();
		const { service, registry, databaseUrl } = running;
		const tenant = await registry.add(makeTenantOf(homeserver()));
		const code = await fetchCode(running, tenant.tenantId);

		await ageSignInCodes(databaseUrl, 9);
		expect(await askAsWindow(running, code)).toEqual(makeNamed(tenant));
		expect(await countSignInCodes(databaseUrl)).toBe(1);
		await ageSignInCodes(databaseUrl, 1);
		expect(await askAsWindow(running, code)).toEqual(REFUSAL);
		expect(await askAsWindow(running, getLogGuard().makeCanary())).toEqual(REFUSAL);

		await waitUntil(
			async () => (await countSignInCodes(databaseUrl)) === 0,
			'the sign-in code to be erased'
		);
		const refused = { reason: 'sign_in_code', requestId: expect.any(String) };
		expect(listLogLines(service, 'homeserver lookup refused')).toEqual([
			expect.objectContaining(refused),
			expect.objectContaining(refused)
		]);
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'code_refused')).toBe(2);
	});

	it('tells the tab that the registry does not hold the home tenant, even one whose removal ends while the request waits for it, and erases its codes with it', async () => {
		const running = await startService();
		const { service, registry, databaseUrl } = running;
		const unknownId = randomUUID();
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const code = await fetchCode(running, tenantId);

		expect(await askAsTab(running, unknownId)).toEqual(TENANT_NOT_SERVED);
		const askedMeanwhile = await removeTenantDuring(databaseUrl, tenantId, () =>
			askAsTab(running, tenantId)
		);
		expect(askedMeanwhile).toEqual(TENANT_NOT_SERVED);

		expect(await askAsWindow(running, code)).toEqual(REFUSAL);
		expect(await countSignInCodes(databaseUrl)).toBe(0);
		// The bridge admin may have to add the tenant that the line names.
		expect(listLogLines(service, 'tenant not served')).toEqual([
			expect.objectContaining({ requestId: expect.any(String), tenantId: unknownId }),
			expect.objectContaining({ requestId: expect.any(String), tenantId })
		]);
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'tenant_not_served')).toBe(2);
	});

	it('refuses a Teams token that does not hold, and a body that is no request for a homeserver, with a status alone', async () => {
		const running = await startService();
		const { service, registry } = running;
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const spoiled = [
			await issueToken(service, { tenantId, expiresInSeconds: -120 }),
			await issueToken(service, { tenantId, signedBy: 'stranger' }),
			getLogGuard().makeCanary()
		];

		for (const teamsToken of spoiled) {
			const body = JSON.stringify({ teams_token: teamsToken });
			expect(await postToClientRoute(service, PATH, { body })).toEqual(REFUSAL);
		}
		for (const post of UNREADABLE_POSTS) {
			expect(await postToClientRoute(service, PATH, post)).toEqual(makeStatusAlone(400));
		}

		const lines = listLogLines(service, 'homeserver lookup refused');
		expect(lines.map(({ reason, check }) => ({ reason, check }))).toEqual([
			{ reason: 'teams_token', check: 'lifetime' },
			{ reason: 'teams_token', check: 'signature' },
			{ reason: 'teams_token', check: 'form' },
			...UNREADABLE_POSTS.map(() => ({ reason: 'request', check: undefined }))
		]);
		const { metricsUrl } = service;
		expect(await fetchHomeserverLookupCount(metricsUrl, 'teams_token_refused')).toBe(3);
		expect(await fetchHomeserverLookupCount(metricsUrl, 'bad_request')).toBe(
			UNREADABLE_POSTS.length
		);
	});

	it("answers the Twake Chat web client's origin only", async () => {
		const running = await startService();
		const { service, registry } = running;
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));
		const teamsToken = await issueToken(service, { tenantId });
		const body = JSON.stringify({ teams_token: teamsToken });
		const otherOrigin = 'https://elsewhere.example';

		expect(await requestPreflight(service, PATH, TWAKE_CHAT_ORIGIN)).toEqual({
			status: 204,
			allowedOrigin: TWAKE_CHAT_ORIGIN,
			allowedMethods: 'POST',
			allowedHeaders: 'content-type'
		});
		expect((await requestPreflight(service, PATH, otherOrigin)).status).toBe(403);
		for (const origin of [otherOrigin, null]) {
			expect(await postToClientRoute(service, PATH, { body, origin })).toEqual(FORBIDDEN);
		}
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'bad_request')).toBe(2);
	});

	it("answers 503 alone while Microsoft's keys do not answer, and names the homeserver once they do", async () => {
		const running = await startService();
		const { service, registry } = running;
		const { tenantId } = await registry.add(makeTenantOf(homeserver()));

		await service.simulator.setHealthy(false);
		expect(await askAsTab(running, tenantId)).toEqual(makeStatusAlone(503));
		await service.simulator.setHealthy(true);
		await fetchCode(running, tenantId);

		expect(listLogLines(service, 'homeserver lookup failed')).toEqual([
			expect.objectContaining({ reason: 'microsoft', requestId: expect.any(String) })
		]);
		expect(await fetchHomeserverLookupCount(service.metricsUrl, 'failed')).toBe(1);
	});

	// The tab of such a deployment knows its homeserver from its own settings.
	it('is not served where the settings name the only home tenant', async () => {
		const service = await startReadyService(services(), homeserver());

		const asked = await fetch(`${service.httpUrl}${PATH}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', origin: TWAKE_CHAT_ORIGIN },
			body: JSON.stringify({ teams_token: await issueToken(service, {}) })
		});

		expect(asked.status).toBe(404);
		expect(await asked.json()).not.toMatchObject({ error: 'tenant_not_served' });
	});
});
