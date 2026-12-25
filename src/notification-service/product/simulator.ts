import { generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { SignJWT, type JSONWebKeySet, type JWK } from 'jose';
import { z } from 'zod';

import type { MicrosoftClient } from '../../config.js';
import { makeServer } from '../../infra/http.js';
import type { Logger } from '../../infra/logger.js';
import { AUTHORITY_URL } from '../../product/graph/client.js';
import type { CallFailure } from '../../product/graph/protocol.js';
import { checkAppToken, makeAppTokenSource } from './app-token.js';
import type { ActivityNotificationRequest, TeamsAppAdapter } from './port.js';
import { toActivityNotificationFailure } from './protocol.js';
import { makeSigningKeys } from './signing-keys.js';
import { TEAMS_TOKEN_SCOPE, verifyTeamsToken } from './teams-token.js';

// About as long as Microsoft's app-only tokens last.
const DEFAULT_TOKEN_LIFETIME_SECONDS = 3_600;
// How long a single sign-on token lasts unless a test asks otherwise.
const TEAMS_TOKEN_LIFETIME_SECONDS = 3_600;

const health = z.object({ healthy: z.boolean() });
const clientRejected = z.object({ rejected: z.boolean() });
const tokenLifetime = z.object({ seconds: z.number().int().positive() });
const delay = z.object({ ms: z.number().int().nonnegative() });
const scriptedFaults = z.object({
	faults: z
		.array(
			z.discriminatedUnion('kind', [
				z.object({ kind: z.literal('forbidden') }),
				z.object({ kind: z.literal('not_found') }),
				z.object({
					kind: z.literal('rate_limited'),
					retryAfterSeconds: z.number().int().min(0).nullable().default(null)
				}),
				z.object({ kind: z.literal('unavailable') }),
				z.object({ kind: z.literal('unanswered') })
			])
		)
		.min(1)
		.max(100)
});
const teamsTokenRequest = z.object({
	teamsUserId: z.guid(),
	tenantId: z.guid().optional(),
	audience: z.string().optional(),
	expiresInSeconds: z.number().int().optional(),
	scope: z.string().optional(),
	version: z.enum(['1.0', '2.0']).optional(),
	signedBy: z.enum(['microsoft', 'stranger']).optional()
});

// A Teams single sign-on token to issue: by default valid in every way, and each option spoils
// one check, as tests ask.
export type TeamsTokenRequest = z.infer<typeof teamsTokenRequest>;

// A key pair Microsoft signs tokens with, and the public half its key set publishes.
interface SigningKey {
	readonly kid: string;
	readonly privateKey: KeyObject;
	readonly publicJwk: JWK;
}

export type ClientCredentialsGrant =
	| { readonly ok: true; readonly accessToken: string; readonly lifetimeSeconds: number }
	| { readonly ok: false; readonly error: 'invalid_client' };

// A token the endpoint issued, and the tenant at whose authority it was asked.
export interface IssuedToken {
	readonly tenantId: string;
	readonly token: string;
}

// An activity notification Microsoft received: the Teams user it goes to, and its request.
export interface ReceivedActivityNotification {
	readonly teamsUserId: string;
	readonly request: ActivityNotificationRequest;
}

// What may befall an activity notification on its way to Microsoft, as Graph answers it: a 403, for
// a Teams user for whom the Teams app is not installed or whom Microsoft does not know; a 404,
// which the service reads as one Microsoft no longer knows; a 429, with the seconds of its
// Retry-After or without one; a 503, when Microsoft is unavailable; or an answer that does not come
// once Microsoft took it.
export type ActivityNotificationFault = z.infer<typeof scriptedFaults>['faults'][number];

// Each time the service sent Microsoft an activity notification: to whom, the fault that befell
// it, if any, and when, in milliseconds since the epoch, by the clock the service's spacing reads.
export interface ActivityNotificationAttempt {
	readonly teamsUserId: string;
	readonly fault: ActivityNotificationFault['kind'] | null;
	readonly at: number;
}

// Microsoft as the simulator plays it for the Teams app, in memory: its token endpoint grants the
// Teams app's Microsoft Entra app an app-only token, unless a test made it reject the app's
// credentials, as when the client secret expired, or made Microsoft stop answering for a while.
// It signs the single sign-on tokens Teams gets for the tab, with a key of its key set, which its
// control surface serves as Microsoft serves a tenant's, and keeps the activity notifications sent,
// unless a test scripted the faults that befall the next ones.
export class SimulatedMicrosoftForTeamsApp {
	readonly #app: MicrosoftClient;
	readonly #homeTenantId: string;
	readonly #issuedTokens: IssuedToken[] = [];
	readonly #activityNotifications: ReceivedActivityNotification[] = [];
	readonly #faults: ActivityNotificationFault[] = [];
	readonly #attempts: ActivityNotificationAttempt[] = [];
	readonly #signingKey = makeSigningKey();
	// A key Microsoft never published, for tokens that only look signed.
	readonly #strangerKey = makeSigningKey();
	#isHealthy = true;
	#isClientRejected = false;
	#tokenLifetimeSeconds = DEFAULT_TOKEN_LIFETIME_SECONDS;
	#delayMs = 0;

	constructor(app: MicrosoftClient, homeTenantId: string) {
		this.#app = app;
		this.#homeTenantId = homeTenantId;
	}

	get isHealthy(): boolean {
		return this.#isHealthy;
	}

	// The keys Microsoft publishes, which prove its tokens.
	get signingKeys(): JSONWebKeySet {
		return { keys: [this.#signingKey.publicJwk] };
	}

	setHealthy(isHealthy: boolean): void {
		this.#isHealthy = isHealthy;
	}

	setClientRejected(isRejected: boolean): void {
		this.#isClientRejected = isRejected;
	}

	setTokenLifetime(seconds: number): void {
		this.#tokenLifetimeSeconds = seconds;
	}

	listIssuedTokens(): readonly IssuedToken[] {
		return this.#issuedTokens;
	}

	listActivityNotifications(): readonly ReceivedActivityNotification[] {
		return this.#activityNotifications;
	}

	setDelay(delayMs: number): void {
		this.#delayMs = delayMs;
	}

	// The faults that befall the next activity notifications, one each, in their order.
	scriptFaults(faults: readonly ActivityNotificationFault[]): void {
		this.#faults.push(...faults);
	}

	listAttempts(): readonly ActivityNotificationAttempt[] {
		return this.#attempts;
	}

	// The Teams colleagues' activity feeds, as the simulator plays an override: a notification of a
	// chain the Teams colleague holds already overrides that one (userTeamwork:
	// sendActivityNotification, updated 2025-11-08, read 2026-12-17), and takes its place, as it did
	// in Teams on the web (docs/research/2026-12-18-chain-id-run.md): how Teams shows an override,
	// Microsoft does not say.
	listActivityFeed(): readonly ReceivedActivityNotification[] {
		const feed: ReceivedActivityNotification[] = [];
		for (const received of this.#activityNotifications) {
			const overriddenIndex = feed.findIndex(
				({ teamsUserId, request }) =>
					teamsUserId === received.teamsUserId && request.chainId === received.request.chainId
			);
			if (overriddenIndex === -1) {
				feed.push(received);
			} else {
				feed[overriddenIndex] = received;
			}
		}
		return feed;
	}

	// Microsoft refuses the activity notification with the next fault a test scripted, or else takes
	// it at once, as it does before an answer that does not come; either way, it answers once the
	// delay a test set is over.
	async receiveActivityNotification(
		teamsUserId: string,
		request: ActivityNotificationRequest
	): Promise<ActivityNotificationFault | null> {
		const fault = this.#faults.shift() ?? null;
		const at = performance.timeOrigin + performance.now();
		this.#attempts.push({ teamsUserId, fault: fault?.kind ?? null, at });
		if (fault === null || fault.kind === 'unanswered') {
			this.#activityNotifications.push({ teamsUserId, request });
		}
		if (this.#delayMs > 0) await sleep(this.#delayMs);
		return fault;
	}

	// The token endpoint's client credentials grant, at a tenant's authority.
	grantClientCredentials(tenantId: string, client: MicrosoftClient): ClientCredentialsGrant {
		const isApp =
			client.clientId === this.#app.clientId && client.clientSecret === this.#app.clientSecret;
		if (this.#isClientRejected || !isApp) return { ok: false, error: 'invalid_client' };
		const accessToken = randomBytes(32).toString('base64url');
		this.#issuedTokens.push({ tenantId, token: accessToken });
		return { ok: true, accessToken, lifetimeSeconds: this.#tokenLifetimeSeconds };
	}

	// A single sign-on token as Teams gets one for the tab, with the claims of Microsoft's example of
	// a decoded token (Add code to enable SSO in your tab app, updated 2026-07-13, read 2026-12-16).
	// It is issued an hour before it ends, which the request may set.
	async issueTeamsToken(request: TeamsTokenRequest): Promise<string> {
		const tenantId = request.tenantId ?? this.#homeTenantId;
		const version = request.version ?? '2.0';
		const expiresAt =
			Math.floor(Date.now() / 1_000) + (request.expiresInSeconds ?? TEAMS_TOKEN_LIFETIME_SECONDS);
		const issuedAt = expiresAt - TEAMS_TOKEN_LIFETIME_SECONDS;
		// Entra gives app ids in lowercase, as it gave the tab prototype's on 2026-12-15, whatever
		// the case of the service's setting.
		const clientId = this.#app.clientId.toLowerCase();
		const claims = {
			aud: request.audience ?? (version === '2.0' ? clientId : `api://chat.twake.test/${clientId}`),
			iss:
				version === '2.0'
					? `${AUTHORITY_URL}/${tenantId}/v2.0`
					: `https://sts.windows.net/${tenantId}/`,
			iat: issuedAt,
			nbf: issuedAt,
			exp: expiresAt,
			name: 'Teams colleague',
			oid: request.teamsUserId,
			preferred_username: 'colleague@contoso.example',
			scp: request.scope ?? TEAMS_TOKEN_SCOPE,
			sub: randomBytes(32).toString('base64url'),
			tid: tenantId,
			ver: version
		};
		const key = request.signedBy === 'stranger' ? this.#strangerKey : this.#signingKey;
		return new SignJWT(claims)
			.setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: this.#signingKey.kid })
			.sign(key.privateKey);
	}
}

// Microsoft's published keys carry no alg, as the test tenant's key set showed on 2026-12-16.
function makeSigningKey(): SigningKey {
	const kid = randomUUID();
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2_048 });
	return {
		kid,
		privateKey,
		publicJwk: { ...publicKey.export({ format: 'jwk' }), kid, use: 'sig' }
	};
}

export interface TeamsAppSimulatorAdapterDeps {
	readonly microsoft: SimulatedMicrosoftForTeamsApp;
	readonly client: MicrosoftClient;
	readonly homeTenantId: string;
	// The simulator's key set on its control surface, which the adapter reads as the Graph adapter
	// reads Microsoft's, so that tests go through the same reads and their failures.
	readonly signingKeysUrl: URL;
	readonly logger: Logger;
}

export function makeTeamsAppSimulatorAdapter({
	microsoft,
	client,
	homeTenantId,
	signingKeysUrl,
	logger
}: TeamsAppSimulatorAdapterDeps): TeamsAppAdapter {
	const fetchAppToken = makeAppTokenSource(async () => {
		if (!microsoft.isHealthy) return { ok: false, failure: 'TRANSIENT' };
		const granted = microsoft.grantClientCredentials(homeTenantId, client);
		if (!granted.ok) return { ok: false, failure: 'CREDENTIALS_REJECTED' };
		const { accessToken, lifetimeSeconds } = granted;
		return { ok: true, value: { accessToken, lifetimeMs: lifetimeSeconds * 1_000 } };
	});
	const keys = makeSigningKeys(signingKeysUrl, logger);
	return {
		checkHealth: () => checkAppToken(fetchAppToken),
		verifyTeamsToken: (token) =>
			verifyTeamsToken(token, keys, { homeTenantId, clientId: client.clientId }),
		sendActivityNotification: async (teamsUserId, request) => {
			const token = await fetchAppToken();
			if (!token.ok) return token;
			// Microsoft that does not answer takes nothing, whatever token the service holds.
			if (!microsoft.isHealthy) return { ok: false, failure: 'TRANSIENT' };
			const fault = await microsoft.receiveActivityNotification(teamsUserId, request);
			return fault === null
				? { ok: true, value: null }
				: toActivityNotificationFailure(makeFaultFailure(fault));
		}
	};
}

// A fault as Graph's answer reads, which names no challenge, nor any wait but a 429's, or as no
// answer at all.
function makeFaultFailure(fault: ActivityNotificationFault): CallFailure {
	const answer = {
		retryAfterMs: null,
		code: null,
		errorCodes: [],
		challenge: null,
		blockedBy: null
	};
	switch (fault.kind) {
		case 'forbidden':
			return { kind: 'answered', status: 403, ...answer };
		case 'not_found':
			return { kind: 'answered', status: 404, ...answer };
		case 'rate_limited': {
			const { retryAfterSeconds } = fault;
			const retryAfterMs = retryAfterSeconds === null ? null : retryAfterSeconds * 1_000;
			return { kind: 'answered', status: 429, ...answer, retryAfterMs };
		}
		case 'unavailable':
			return { kind: 'answered', status: 503, ...answer };
		case 'unanswered':
			return { kind: 'unanswered' };
	}
}

// Where the simulator serves a tenant's key set, at the path of Microsoft's jwks_uri.
export function makeSimulatorSigningKeysUrl(controlSurfaceUrl: string, tenantId: string): URL {
	return new URL(`/${tenantId}/discovery/v2.0/keys`, controlSurfaceUrl);
}

// The simulator's control surface, on a port of its own, through which tests play Microsoft.
export function makeTeamsAppSimulatorServer(
	microsoft: SimulatedMicrosoftForTeamsApp
): FastifyInstance {
	const app = makeServer();
	app.put('/_control/health', async (request, reply) => {
		const parsed = health.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected healthy' });
		microsoft.setHealthy(parsed.data.healthy);
		return reply.code(204).send();
	});
	app.put('/_control/client-rejected', async (request, reply) => {
		const parsed = clientRejected.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected rejected' });
		microsoft.setClientRejected(parsed.data.rejected);
		return reply.code(204).send();
	});
	app.put('/_control/delay', async (request, reply) => {
		const parsed = delay.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected ms' });
		microsoft.setDelay(parsed.data.ms);
		return reply.code(204).send();
	});
	app.post('/_control/faults', async (request, reply) => {
		const parsed = scriptedFaults.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected faults' });
		microsoft.scriptFaults(parsed.data.faults);
		return reply.code(204).send();
	});
	app.put('/_control/token-lifetime', async (request, reply) => {
		const parsed = tokenLifetime.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected seconds' });
		microsoft.setTokenLifetime(parsed.data.seconds);
		return reply.code(204).send();
	});
	app.get('/_control/tokens', async () => ({ tokens: microsoft.listIssuedTokens() }));
	app.get('/_control/activity-notifications', async () => ({
		activityNotifications: microsoft.listActivityNotifications()
	}));
	app.get('/_control/activity-feed', async () => ({
		activityNotifications: microsoft.listActivityFeed()
	}));
	app.get('/_control/activity-notification-attempts', async () => ({
		attempts: microsoft.listAttempts()
	}));
	app.post('/_control/teams-tokens', async (request, reply) => {
		const parsed = teamsTokenRequest.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected teamsUserId' });
		return { token: await microsoft.issueTeamsToken(parsed.data) };
	});
	// Microsoft's jwks_uri, for any tenant; a Microsoft that stopped answering answers an error.
	app.get('/:tenantId/discovery/v2.0/keys', async (_request, reply) => {
		if (!microsoft.isHealthy) return reply.code(503).send();
		return microsoft.signingKeys;
	});
	return app;
}
