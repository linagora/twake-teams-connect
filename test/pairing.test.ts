import { fastify } from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import {
	FORBIDDEN,
	makeStatusAlone,
	callClientRoute,
	requestPreflight,
	type ClientRequest
} from './harness/client-routes.js';
import type { LogGuard } from './harness/log-guard.js';
import { fetchPairingCount } from './harness/metrics.js';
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
	PAIRING_ID,
	PAIRING_PATH,
	pairedPusher,
	pairSession,
	PUSHER_APP_ID,
	registerColleague,
	requestPairing,
	requestTokens
} from './harness/pairing.js';
import { createDatabase, dumpDatabase } from './harness/postgres.js';
import { findFreePort, type ServiceEnv } from './harness/service-process.js';

// What the tab reads of an answer other than a pairing's: a status and nothing more.
const REFUSAL = makeStatusAlone(401);
const BAD_REQUEST = makeStatusAlone(400);
const FAILURE = makeStatusAlone(503);

interface SpoiledTeamsToken {
	// The check the token fails, which its log line names.
	readonly check: string;
	readonly spoiling: Omit<TeamsTokenOptions, 'teamsUserId'>;
}

// A v1.0 token comes from another issuer. Expired beyond the service's minute of tolerance for
// clocks.
const SPOILED_TEAMS_TOKENS: readonly SpoiledTeamsToken[] = [
	{ check: 'issuer', spoiling: { tenantId: randomUUID() } },
	{ check: 'audience', spoiling: { audience: randomUUID() } },
	{ check: 'lifetime', spoiling: { expiresInSeconds: -120 } },
	{ check: 'signature', spoiling: { signedBy: 'stranger' } },
	{ check: 'signature', spoiling: { signedBy: 'microsoft_for_another_tenant' } },
	{ check: 'issuer', spoiling: { version: '1.0' } },
	{ check: 'scope', spoiling: { scope: 'User.Read' } }
];

// The bodies that are no request to pair: of other fields, not JSON, longer than any pair of
// tokens, or of another type.
const UNREADABLE_POSTS: readonly ClientRequest[] = [
	{ body: '{"teams_token":42}' },
	{ body: 'not json' },
	{ body: JSON.stringify({ teams_token: 'a'.repeat(17 * 1_024), openid_token: 'b' }) },
	{ body: 'teams_token=a&openid_token=b', contentType: 'application/x-www-form-urlencoded' }
];

// Pairing a Teams colleague's Teams account with their Twake Chat account, from the Twake Chat tab
// (#192): a Matrix client plays the tab, and the simulator signs the Teams tokens.
describe('pairing', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> =>
		startReadyService(services(), homeserver(), overrides);

	// The test's canaries, which the harness's helpers add the tokens, the pushkey and the Teams
	// colleague to.
	const getLogGuard = (): LogGuard => services().logGuard;

	it('pairs a Teams colleague who brings a Teams token and an OpenID token, keeps neither token nor the pushkey, and the homeserver holds the pusher the tab sets with the answer', async () => {
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const service = await startService({ DATABASE_URL: databaseUrl });
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const tokens = await requestTokens(service, session, { teamsUserId }, getLogGuard());

		const answer = await requestPairing(service, tokens);

		expect(answer.status).toBe(201);
		const pusher = pairedPusher.parse(answer.body);
		services().logGuard.addCanary(pusher.pushkey);
		expect(pusher).toEqual({
			app_id: PUSHER_APP_ID,
			pushkey: pusher.pushkey,
			data: { url: service.pushGatewayUrl }
		});
		await session.setHttpPusher(pusher.app_id, pusher.pushkey, pusher.data.url);
		expect(await session.fetchPushers()).toEqual([
			{ kind: 'http', appId: PUSHER_APP_ID, pushkey: pusher.pushkey, url: service.pushGatewayUrl }
		]);
		expect(listLogLines(service, 'pairing made')).toEqual([
			expect.objectContaining({
				pairingId: expect.stringMatching(PAIRING_ID),
				requestId: expect.any(String)
			})
		]);
		expect(await fetchPairingCount(service.metricsUrl, 'made')).toBe(1);
		const dump = await dumpDatabase(databaseUrl);
		const secrets = [tokens.teamsToken, tokens.openIdToken, pusher.pushkey];
		expect(secrets.filter((secret) => dump.includes(secret))).toEqual([]);
	});

	it('pairs another session of the same Teams colleague apart, with a pushkey of its own', async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const otherSession = await session.logInAgain();

		const pushkeys = [
			await pairSession(service, session, teamsUserId, getLogGuard()),
			await pairSession(service, otherSession, teamsUserId, getLogGuard())
		];

		expect(new Set(pushkeys).size).toBe(2);
		const listed = await otherSession.fetchPushers();
		expect(listed.map((pusher) => pusher.pushkey).sort()).toEqual([...pushkeys].sort());
		const pairingIds = listLogLines(service, 'pairing made').map((line) => line['pairingId']);
		expect(new Set(pairingIds).size).toBe(2);
	});

	// Entra gives app ids in lowercase, as it gave the tab prototype's on 2026-12-15, and the
	// simulator writes them so in the tokens it signs.
	it("pairs with a Teams token for the Teams app's Entra app whose client id the setting writes in capitals", async () => {
		const service = await startService({ MICROSOFT_CLIENT_ID: randomUUID().toUpperCase() });
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());

		expect(await pairSession(service, session, teamsUserId, getLogGuard())).toEqual(
			expect.any(String)
		);
	});

	it('refuses a Teams token of another tenant, for another audience, expired, badly signed, of v1.0, without the scope or garbled, with a status alone, and counts each refusal', async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const { logGuard } = services();

		for (const { spoiling } of SPOILED_TEAMS_TOKENS) {
			const tokens = await requestTokens(
				service,
				session,
				{ teamsUserId, ...spoiling },
				getLogGuard()
			);
			expect(await requestPairing(service, tokens)).toEqual(REFUSAL);
		}
		const { openIdToken } = await requestTokens(service, session, { teamsUserId }, getLogGuard());
		const garbled = { teamsToken: logGuard.makeCanary(), openIdToken };
		expect(await requestPairing(service, garbled)).toEqual(REFUSAL);

		const checks = [...SPOILED_TEAMS_TOKENS.map(({ check }) => check), 'form'];
		expect(listLogLines(service, 'pairing refused')).toEqual(
			checks.map((check) =>
				expect.objectContaining({ reason: 'teams_token', check, requestId: expect.any(String) })
			)
		);
		expect(await fetchPairingCount(service.metricsUrl, 'teams_token_refused')).toBe(checks.length);
		expect(await fetchPairingCount(service.metricsUrl, 'made')).toBe(0);
	});

	it('refuses an OpenID token the homeserver does not vouch for, with a status alone', async () => {
		const service = await startService();
		const { logGuard } = services();
		const teamsUserId = logGuard.addCanary(randomUUID());
		const teamsToken = logGuard.addCanary(await service.simulator.issueTeamsToken({ teamsUserId }));
		const openIdToken = logGuard.makeCanary();

		expect(await requestPairing(service, { teamsToken, openIdToken })).toEqual(REFUSAL);
		expect(listLogLines(service, 'pairing refused')).toEqual([
			expect.objectContaining({ reason: 'openid_token' })
		]);
		expect(await fetchPairingCount(service.metricsUrl, 'openid_token_refused')).toBe(1);
	});

	// As when the service's homeserver setting leads to another sponsor's homeserver.
	it("refuses an OpenID token the homeserver vouches for as one of another server's users", async () => {
		const service = await startService({ HOMESERVER_NAME: 'sponsor.example' });
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());

		const tokens = await requestTokens(service, session, { teamsUserId }, getLogGuard());

		expect(await requestPairing(service, tokens)).toEqual(REFUSAL);
		expect(await fetchPairingCount(service.metricsUrl, 'openid_token_refused')).toBe(1);
	});

	it("answers the Twake Chat web client's origin only: its preflight passes, and any other origin, or none, gets 403 without leave to read it", async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
		const otherOrigin = 'https://elsewhere.example';

		expect(await requestPreflight(service, PAIRING_PATH, TWAKE_CHAT_ORIGIN)).toEqual({
			status: 204,
			allowedOrigin: TWAKE_CHAT_ORIGIN,
			allowedMethods: 'POST, DELETE',
			allowedHeaders: 'content-type'
		});
		expect(await requestPreflight(service, PAIRING_PATH, otherOrigin)).toEqual({
			status: 403,
			allowedOrigin: null,
			allowedMethods: null,
			allowedHeaders: null
		});
		for (const origin of [otherOrigin, null]) {
			const tokens = await requestTokens(service, session, { teamsUserId }, getLogGuard());
			expect(await requestPairing(service, tokens, origin)).toEqual(FORBIDDEN);
		}
		expect(await fetchPairingCount(service.metricsUrl, 'bad_request')).toBe(2);
		expect(await fetchPairingCount(service.metricsUrl, 'made')).toBe(0);
	});

	it('answers 400 alone to a body that is not a request to pair: of other fields, not JSON, too long or of another type', async () => {
		const service = await startService();

		for (const post of UNREADABLE_POSTS) {
			expect(await callClientRoute(service, PAIRING_PATH, post)).toEqual(BAD_REQUEST);
		}
		expect(await fetchPairingCount(service.metricsUrl, 'bad_request')).toBe(
			UNREADABLE_POSTS.length
		);
	});

	it('answers 503 alone when the homeserver sends it to another address, which it does not call', async () => {
		const calls: string[] = [];
		const elsewhere = fastify();
		elsewhere.get('/*', async (request, reply) => {
			calls.push(request.url);
			return reply.send({ sub: '@someone:elsewhere.test' });
		});
		const redirecting = fastify();
		try {
			const elsewhereUrl = await elsewhere.listen({ host: '127.0.0.1', port: 0 });
			redirecting.get('/*', async (_request, reply) => reply.redirect(`${elsewhereUrl}/inside`));
			const url = await redirecting.listen({ host: '127.0.0.1', port: 0 });
			const service = await startService({ HOMESERVER_URL: url });
			const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());
			const tokens = await requestTokens(service, session, { teamsUserId }, getLogGuard());

			expect(await requestPairing(service, tokens)).toEqual(FAILURE);
			expect(calls).toEqual([]);
		} finally {
			await redirecting.close();
			await elsewhere.close();
		}
	});

	it("answers 503 alone while Microsoft's keys or the homeserver do not answer, and pairs once they do", async () => {
		const closedPort = await findFreePort();
		const unreachable = await startService({ HOMESERVER_URL: `http://127.0.0.1:${closedPort}` });
		const service = await startService();
		const { session, teamsUserId } = await registerColleague(homeserver(), getLogGuard());

		const unreachableTokens = await requestTokens(
			unreachable,
			session,
			{ teamsUserId },
			getLogGuard()
		);
		expect(await requestPairing(unreachable, unreachableTokens)).toEqual(FAILURE);
		await service.simulator.setHealthy(false);
		expect(
			await requestPairing(
				service,
				await requestTokens(service, session, { teamsUserId }, getLogGuard())
			)
		).toEqual(FAILURE);
		await service.simulator.setHealthy(true);
		await pairSession(service, session, teamsUserId, getLogGuard());

		expect(listLogLines(unreachable, 'pairing failed')).toEqual([
			expect.objectContaining({ reason: 'homeserver', requestId: expect.any(String) })
		]);
		expect(listLogLines(service, 'microsoft refused a call')).toEqual([
			expect.objectContaining({ operation: 'fetchSigningKeys', status: 503 })
		]);
		expect(listLogLines(service, 'pairing failed')).toEqual([
			expect.objectContaining({ reason: 'microsoft' })
		]);
		expect(await fetchPairingCount(unreachable.metricsUrl, 'failed')).toBe(1);
		expect(await fetchPairingCount(service.metricsUrl, 'failed')).toBe(1);
		expect(await fetchPairingCount(service.metricsUrl, 'made')).toBe(1);
	});
});
