import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';
import { z } from 'zod';

import type { TestMatrixUser } from './harness/matrix-user.js';
import { fetchMetric } from './harness/metrics.js';
import {
	listLogLines,
	SERVICE_START_WAIT,
	TWAKE_CHAT_ORIGIN,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService,
	type TeamsTokenOptions
} from './harness/notification-service.js';
import {
	postToPairingRoute,
	requestPairing,
	requestPairingPreflight,
	type PairingPost,
	type PairingRequest
} from './harness/pairing.js';
import { createDatabase, dumpDatabase } from './harness/postgres.js';
import { findFreePort, type ServiceEnv } from './harness/service-process.js';
import { isReady } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// The app id of the notification service's pushers (spec #188).
const APP_ID = 'com.linagora.twake_teams_connect.activity';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const pairedPusher = z.object({
	app_id: z.string(),
	pushkey: z.string(),
	data: z.object({ url: z.string() })
});

// What the tab reads of an answer other than a pairing's: a status and nothing more.
const REFUSAL = { status: 401, body: null, allowedOrigin: TWAKE_CHAT_ORIGIN };
const BAD_REQUEST = { status: 400, body: null, allowedOrigin: TWAKE_CHAT_ORIGIN };
const FAILURE = { status: 503, body: null, allowedOrigin: TWAKE_CHAT_ORIGIN };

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
	{ check: 'issuer', spoiling: { version: '1.0' } },
	{ check: 'scope', spoiling: { scope: 'User.Read' } }
];

// The bodies that are no request to pair: of other fields, not JSON, longer than any pair of
// tokens, or of another type.
const UNREADABLE_POSTS: readonly PairingPost[] = [
	{ body: '{"teams_token":42}' },
	{ body: 'not json' },
	{ body: JSON.stringify({ teams_token: 'a'.repeat(17 * 1_024), openid_token: 'b' }) },
	{ body: 'teams_token=a&openid_token=b', contentType: 'application/x-www-form-urlencoded' }
];

async function fetchPairingCount(
	service: RunningNotificationService,
	outcome: string
): Promise<number> {
	return (await fetchMetric(service.metricsUrl, 'teams_connect_pairings_total', { outcome })) ?? 0;
}

// Pairing a Teams colleague's Teams account with their Twake Chat account, from the Twake Chat tab
// (#192): a Matrix client plays the tab, and the simulator signs the Teams tokens.
describe('pairing', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	// A notification service on the file's homeserver, once it is ready.
	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> => {
		const service = await services().start({ HOMESERVER_URL: homeserver().url, ...overrides });
		await waitUntil(() => isReady(service.httpUrl), 'the service to be ready', SERVICE_START_WAIT);
		return service;
	};

	// A Teams colleague's Twake Chat session on the file's homeserver, and their Teams user id: the
	// logs name neither.
	const registerColleague = async (): Promise<{
		session: TestMatrixUser;
		teamsUserId: string;
	}> => {
		const { logGuard } = services();
		const session = await homeserver().registerUser('colleague');
		logGuard.addCanary(session.userId);
		return { session, teamsUserId: logGuard.addCanary(randomUUID()) };
	};

	// The two tokens the tab brings, from the service's simulator and the session's homeserver.
	const requestTokens = async (
		service: RunningNotificationService,
		session: TestMatrixUser,
		teamsToken: TeamsTokenOptions
	): Promise<PairingRequest> => {
		const { logGuard } = services();
		return {
			teamsToken: logGuard.addCanary(await service.simulator.issueTeamsToken(teamsToken)),
			openIdToken: logGuard.addCanary((await session.requestOpenIdToken()).accessToken)
		};
	};

	// Pairs a session of the Teams user as the tab does, sets the pusher the answer gives, and
	// gives its pushkey.
	const pairSession = async (
		service: RunningNotificationService,
		session: TestMatrixUser,
		teamsUserId: string
	): Promise<string> => {
		const answer = await requestPairing(
			service,
			await requestTokens(service, session, { teamsUserId })
		);
		expect(answer.status).toBe(201);
		const pusher = pairedPusher.parse(answer.body);
		services().logGuard.addCanary(pusher.pushkey);
		await session.setHttpPusher(pusher.app_id, pusher.pushkey, pusher.data.url);
		return pusher.pushkey;
	};

	it('pairs a Teams colleague who brings a Teams token and an OpenID token, keeps neither token nor the pushkey, and the homeserver holds the pusher the tab sets with the answer', async () => {
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const service = await startService({ DATABASE_URL: databaseUrl });
		const { session, teamsUserId } = await registerColleague();
		const tokens = await requestTokens(service, session, { teamsUserId });

		const answer = await requestPairing(service, tokens);

		expect(answer.status).toBe(201);
		const pusher = pairedPusher.parse(answer.body);
		services().logGuard.addCanary(pusher.pushkey);
		expect(pusher).toEqual({
			app_id: APP_ID,
			pushkey: pusher.pushkey,
			data: { url: service.pushGatewayUrl }
		});
		await session.setHttpPusher(pusher.app_id, pusher.pushkey, pusher.data.url);
		expect(await session.fetchPushers()).toEqual([
			{ kind: 'http', appId: APP_ID, pushkey: pusher.pushkey, url: service.pushGatewayUrl }
		]);
		expect(listLogLines(service, 'pairing made')).toEqual([
			expect.objectContaining({
				pairingId: expect.stringMatching(UUID),
				requestId: expect.any(String)
			})
		]);
		expect(await fetchPairingCount(service, 'made')).toBe(1);
		const dump = await dumpDatabase(databaseUrl);
		const secrets = [tokens.teamsToken, tokens.openIdToken, pusher.pushkey];
		expect(secrets.filter((secret) => dump.includes(secret))).toEqual([]);
	});

	it('pairs another session of the same Teams colleague apart, with a pushkey of its own', async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague();
		const otherSession = await session.logInAgain();

		const pushkeys = [
			await pairSession(service, session, teamsUserId),
			await pairSession(service, otherSession, teamsUserId)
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
		const { session, teamsUserId } = await registerColleague();

		expect(await pairSession(service, session, teamsUserId)).toEqual(expect.any(String));
	});

	it('refuses a Teams token of another tenant, for another audience, expired, badly signed, of v1.0, without the scope or garbled, with a status alone, and counts each refusal', async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague();
		const { logGuard } = services();

		for (const { spoiling } of SPOILED_TEAMS_TOKENS) {
			const tokens = await requestTokens(service, session, { teamsUserId, ...spoiling });
			expect(await requestPairing(service, tokens)).toEqual(REFUSAL);
		}
		const { openIdToken } = await requestTokens(service, session, { teamsUserId });
		const garbled = { teamsToken: logGuard.makeCanary(), openIdToken };
		expect(await requestPairing(service, garbled)).toEqual(REFUSAL);

		const checks = [...SPOILED_TEAMS_TOKENS.map(({ check }) => check), 'form'];
		expect(listLogLines(service, 'pairing refused')).toEqual(
			checks.map((check) =>
				expect.objectContaining({ reason: 'teams_token', check, requestId: expect.any(String) })
			)
		);
		expect(await fetchPairingCount(service, 'teams_token_refused')).toBe(checks.length);
		expect(await fetchPairingCount(service, 'made')).toBe(0);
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
		expect(await fetchPairingCount(service, 'openid_token_refused')).toBe(1);
	});

	// As when the service's homeserver setting leads to another sponsor's homeserver.
	it("refuses an OpenID token the homeserver vouches for as one of another server's users", async () => {
		const service = await startService({ HOMESERVER_NAME: 'sponsor.example' });
		const { session, teamsUserId } = await registerColleague();

		const tokens = await requestTokens(service, session, { teamsUserId });

		expect(await requestPairing(service, tokens)).toEqual(REFUSAL);
		expect(await fetchPairingCount(service, 'openid_token_refused')).toBe(1);
	});

	it("answers the Twake Chat web client's origin only: its preflight passes, and any other origin, or none, gets 403 without leave to read it", async () => {
		const service = await startService();
		const { session, teamsUserId } = await registerColleague();
		const otherOrigin = 'https://elsewhere.example';

		expect(await requestPairingPreflight(service, TWAKE_CHAT_ORIGIN)).toEqual({
			status: 204,
			allowedOrigin: TWAKE_CHAT_ORIGIN,
			allowedMethods: 'POST',
			allowedHeaders: 'content-type'
		});
		expect(await requestPairingPreflight(service, otherOrigin)).toEqual({
			status: 403,
			allowedOrigin: null,
			allowedMethods: null,
			allowedHeaders: null
		});
		for (const origin of [otherOrigin, null]) {
			const tokens = await requestTokens(service, session, { teamsUserId });
			expect(await requestPairing(service, tokens, origin)).toEqual({
				status: 403,
				body: null,
				allowedOrigin: null
			});
		}
		expect(await fetchPairingCount(service, 'bad_request')).toBe(2);
		expect(await fetchPairingCount(service, 'made')).toBe(0);
	});

	it('answers 400 alone to a body that is not a request to pair: of other fields, not JSON, too long or of another type', async () => {
		const service = await startService();

		for (const post of UNREADABLE_POSTS) {
			expect(await postToPairingRoute(service, post)).toEqual(BAD_REQUEST);
		}
		expect(await fetchPairingCount(service, 'bad_request')).toBe(UNREADABLE_POSTS.length);
	});

	it("answers 503 alone while Microsoft's keys or the homeserver do not answer, and pairs once they do", async () => {
		const closedPort = await findFreePort();
		const unreachable = await startService({ HOMESERVER_URL: `http://127.0.0.1:${closedPort}` });
		const service = await startService();
		const { session, teamsUserId } = await registerColleague();

		const unreachableTokens = await requestTokens(unreachable, session, { teamsUserId });
		expect(await requestPairing(unreachable, unreachableTokens)).toEqual(FAILURE);
		await service.simulator.setHealthy(false);
		expect(
			await requestPairing(service, await requestTokens(service, session, { teamsUserId }))
		).toEqual(FAILURE);
		await service.simulator.setHealthy(true);
		await pairSession(service, session, teamsUserId);

		expect(listLogLines(unreachable, 'pairing failed')).toEqual([
			expect.objectContaining({ reason: 'homeserver', requestId: expect.any(String) })
		]);
		expect(listLogLines(service, 'microsoft refused a call')).toEqual([
			expect.objectContaining({ operation: 'fetchSigningKeys', status: 503 })
		]);
		expect(listLogLines(service, 'pairing failed')).toEqual([
			expect.objectContaining({ reason: 'microsoft' })
		]);
		expect(await fetchPairingCount(unreachable, 'failed')).toBe(1);
		expect(await fetchPairingCount(service, 'failed')).toBe(1);
		expect(await fetchPairingCount(service, 'made')).toBe(1);
	});
});
