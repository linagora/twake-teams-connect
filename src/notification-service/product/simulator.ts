import { generateKeyPairSync, randomBytes, randomUUID, type KeyObject } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import { SignJWT, type JSONWebKeySet, type JWK } from 'jose';
import { z } from 'zod';

import type { MicrosoftClient } from '../../config.js';
import { makeServer } from '../../infra/http.js';
import type { Logger } from '../../infra/logger.js';
import type { CallFailure } from '../../product/graph/protocol.js';
import { isSameTeamsUser, type TeamsUser } from '../../product/port.js';
import { ACTIVITY_TYPES } from './activity-types.js';
import { checkAppToken, makeAppTokenSource } from './app-token.js';
import type { ActivityNotificationRequest, TeamsAppAdapter } from './port.js';
import { toActivityNotificationFailure, toAppTokenFailure } from './protocol.js';
import { makeSigningKeys, SIGNING_KEYS_PATH } from './signing-keys.js';
import {
	makeTokenIssuer,
	TEAMS_TOKEN_SCOPE,
	TENANT_PLACEHOLDER,
	verifyTeamsToken
} from './teams-token.js';

// About as long as Microsoft's app-only tokens last.
const DEFAULT_TOKEN_LIFETIME_SECONDS = 3_600;
// How long a single sign-on token lasts unless a test asks otherwise.
const TEAMS_TOKEN_LIFETIME_SECONDS = 3_600;
// The tenant whose own key Microsoft publishes among those that serve every tenant: the one of
// personal Microsoft accounts (Access tokens in the Microsoft identity platform, updated 2026-12-05,
// read 2026-12-26).
const TENANT_WITH_ITS_OWN_KEY = '9188040d-6c67-4c5b-b112-36a304b66dad';

// What Microsoft's answer says beside its status, for an answer that says nothing more.
const PLAIN_ANSWER = {
	retryAfterMs: null,
	code: null,
	errorCodes: [],
	challenge: null,
	blockedBy: null,
	namesLicence: false
};

const health = z.object({ healthy: z.boolean() });
const clientRejected = z.object({ rejected: z.boolean() });
const tenantsWithoutApp = z.object({ tenantIds: z.array(z.guid()) });
const tokenLifetime = z.object({ seconds: z.number().int().positive() });
const delay = z.object({
	ms: z.number().int().nonnegative(),
	tenantId: z.guid().nullable().default(null)
});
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
				z.object({ kind: z.literal('unanswered') }),
				z.object({ kind: z.literal('undeclared') })
			])
		)
		.min(1)
		.max(100)
});
const installedActivityTypes = z.object({
	activityTypes: z.array(z.object({ type: z.string(), templateText: z.string() }))
});
const teamsTokenRequest = z.object({
	teamsUserId: z.guid(),
	tenantId: z.guid().optional(),
	audience: z.string().optional(),
	expiresInSeconds: z.number().int().optional(),
	scope: z.string().optional(),
	version: z.enum(['1.0', '2.0']).optional(),
	signedBy: z.enum(['microsoft', 'microsoft_for_another_tenant', 'stranger']).optional()
});

// A Teams single sign-on token to issue: by default valid in every way, and each option spoils
// one check, as tests ask.
export type TeamsTokenRequest = z.infer<typeof teamsTokenRequest>;

// The public half of a key pair as Microsoft's key set publishes it, with the issuer it serves.
interface PublishedKey extends JWK {
	readonly issuer: string;
}

// A key pair Microsoft signs tokens with, and the public half its key set publishes.
interface SigningKey {
	readonly kid: string;
	readonly privateKey: KeyObject;
	readonly publicJwk: PublishedKey;
}

// What the token endpoint answers the client credentials flow: a token, or Microsoft's error, with
// the status it comes with.
export type ClientCredentialsGrant =
	| { readonly ok: true; readonly accessToken: string; readonly lifetimeSeconds: number }
	| {
			readonly ok: false;
			readonly status: 400 | 401;
			readonly error: 'invalid_client' | 'unauthorized_client';
	  };

// A token the endpoint issued, and the tenant at whose authority it was asked.
export interface IssuedToken {
	readonly tenantId: string;
	readonly token: string;
}

// An activity notification Microsoft received: the Teams user it goes to, and its request.
export interface ReceivedActivityNotification extends TeamsUser {
	readonly request: ActivityNotificationRequest;
}

// What may befall an activity notification on its way to Microsoft, as Graph answers it: a 403, for
// a Teams user for whom the Teams app is not installed or whom Microsoft does not know; a 404,
// which the service reads as one Microsoft no longer knows; a 429, with the seconds of its
// Retry-After or without one; a 503, when Microsoft is unavailable; an answer that does not come
// once Microsoft took it; or a 400, which the simulator gives of itself, for a type or a parameter
// that the installed Teams app does not declare.
export type ActivityNotificationFault = z.infer<typeof scriptedFaults>['faults'][number];

// An activity type that the installed Teams app declares, with its text, which names its parameters
// in braces.
export type InstalledActivityType = z.infer<typeof installedActivityTypes>['activityTypes'][number];

// Each time the service sent Microsoft an activity notification: to whom, the fault that befell
// it, if any, and when, in milliseconds since the epoch, by the clock the service's spacing reads.
export interface ActivityNotificationAttempt extends TeamsUser {
	readonly fault: ActivityNotificationFault['kind'] | null;
	readonly at: number;
}

// Microsoft as the simulator plays it for the Teams app, in memory: its token endpoint grants the
// Teams app's Microsoft Entra app an app-only token at each tenant's authority, unless a test made it
// reject the app's credentials, as when the client secret expired, took the app out of a tenant, or
// made Microsoft stop answering for a while. It signs the single sign-on tokens Teams gets for the
// tab, with a key of its key set, which its control surface serves as Microsoft serves every
// tenant's, and keeps the activity notifications sent, unless a test scripted the faults that befall
// the next ones.
export class SimulatedMicrosoftForTeamsApp {
	readonly #app: MicrosoftClient;
	readonly #appTenantId: string;
	readonly #issuedTokens: IssuedToken[] = [];
	readonly #activityNotifications: ReceivedActivityNotification[] = [];
	readonly #faults: ActivityNotificationFault[] = [];
	readonly #attempts: ActivityNotificationAttempt[] = [];
	#installedActivityTypes: readonly InstalledActivityType[] = ACTIVITY_TYPES.map(
		({ type, texts }) => ({ type, templateText: texts.en.templateText })
	);
	readonly #signingKey = makeSigningKey(TENANT_PLACEHOLDER);
	readonly #otherTenantKey = makeSigningKey(TENANT_WITH_ITS_OWN_KEY);
	// A key Microsoft never published, for tokens that only look signed.
	readonly #strangerKey = makeSigningKey(TENANT_PLACEHOLDER);
	#isHealthy = true;
	#isClientRejected = false;
	#tenantsWithoutApp: ReadonlySet<string> = new Set();
	#tokenLifetimeSeconds = DEFAULT_TOKEN_LIFETIME_SECONDS;
	#delayMs = 0;
	readonly #delaysOfTenants = new Map<string, number>();

	// The tenant that registers the app is the one of the tokens it issues, unless a test names
	// another.
	constructor(app: MicrosoftClient, appTenantId: string) {
		this.#app = app;
		this.#appTenantId = appTenantId;
	}

	get isHealthy(): boolean {
		return this.#isHealthy;
	}

	// The keys Microsoft publishes, which prove its tokens: each names the issuer it serves, every
	// tenant's or one tenant's alone.
	get signingKeys(): JSONWebKeySet {
		return { keys: [this.#signingKey.publicJwk, this.#otherTenantKey.publicJwk] };
	}

	setHealthy(isHealthy: boolean): void {
		this.#isHealthy = isHealthy;
	}

	setClientRejected(isRejected: boolean): void {
		this.#isClientRejected = isRejected;
	}

	// The tenants where the app has no presence, as where nobody installed it.
	setTenantsWithoutApp(tenantIds: readonly string[]): void {
		this.#tenantsWithoutApp = new Set(tenantIds);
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

	// How long Microsoft takes to answer an activity notification, once it took it: for one home
	// tenant, or for every other one.
	setDelay(delayMs: number, tenantId: string | null): void {
		if (tenantId === null) {
			this.#delayMs = delayMs;
		} else {
			this.#delaysOfTenants.set(tenantId, delayMs);
		}
	}

	// The faults that befall the next activity notifications, one each, in their order.
	scriptFaults(faults: readonly ActivityNotificationFault[]): void {
		this.#faults.push(...faults);
	}

	listAttempts(): readonly ActivityNotificationAttempt[] {
		return this.#attempts;
	}

	// What the installed Teams app declares, in place of what this version's package does.
	setInstalledActivityTypes(activityTypes: readonly InstalledActivityType[]): void {
		this.#installedActivityTypes = activityTypes;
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
				(shown) =>
					isSameTeamsUser(shown, received) && shown.request.chainId === received.request.chainId
			);
			if (overriddenIndex === -1) {
				feed.push(received);
			} else {
				feed[overriddenIndex] = received;
			}
		}
		return feed;
	}

	// Microsoft refuses the activity notification with the next fault a test scripted, or for what
	// the installed Teams app does not declare, or else takes it at once, as it does before an answer
	// that does not come; either way, it answers once the delay a test set is over.
	async receiveActivityNotification(
		recipient: TeamsUser,
		request: ActivityNotificationRequest
	): Promise<ActivityNotificationFault | null> {
		const fault = this.#faults.shift() ?? findUndeclared(request, this.#installedActivityTypes);
		const at = performance.timeOrigin + performance.now();
		this.#attempts.push({ ...recipient, fault: fault?.kind ?? null, at });
		if (fault === null || fault.kind === 'unanswered') {
			this.#activityNotifications.push({ ...recipient, request });
		}
		const delayMs = this.#delaysOfTenants.get(recipient.tenantId) ?? this.#delayMs;
		if (delayMs > 0) await sleep(delayMs);
		return fault;
	}

	// The token endpoint's client credentials grant, at a tenant's authority: Microsoft answers
	// invalid_client to credentials it rejects and unauthorized_client where the app has no presence
	// (Microsoft Entra authentication and authorization error codes, updated 2026-12-05, read
	// 2026-12-26), with the statuses of the errors' own framework (RFC 6749, section 5.2).
	grantClientCredentials(tenantId: string, client: MicrosoftClient): ClientCredentialsGrant {
		const isApp =
			client.clientId === this.#app.clientId && client.clientSecret === this.#app.clientSecret;
		if (this.#isClientRejected || !isApp) {
			return { ok: false, status: 401, error: 'invalid_client' };
		}
		if (this.#tenantsWithoutApp.has(tenantId)) {
			return { ok: false, status: 400, error: 'unauthorized_client' };
		}
		const accessToken = randomBytes(32).toString('base64url');
		this.#issuedTokens.push({ tenantId, token: accessToken });
		return { ok: true, accessToken, lifetimeSeconds: this.#tokenLifetimeSeconds };
	}

	// A single sign-on token as Teams gets one for the tab, with the claims of Microsoft's example of
	// a decoded token (Add code to enable SSO in your tab app, updated 2026-07-13, read 2026-12-16).
	// It is issued an hour before it ends, which the request may set.
	async issueTeamsToken(request: TeamsTokenRequest): Promise<string> {
		const tenantId = request.tenantId ?? this.#appTenantId;
		const version = request.version ?? '2.0';
		const expiresAt =
			Math.floor(Date.now() / 1_000) + (request.expiresInSeconds ?? TEAMS_TOKEN_LIFETIME_SECONDS);
		const issuedAt = expiresAt - TEAMS_TOKEN_LIFETIME_SECONDS;
		// Entra gives app ids in lowercase, as it gave the tab prototype's on 2026-12-15, whatever
		// the case of the service's setting.
		const clientId = this.#app.clientId.toLowerCase();
		const claims = {
			aud: request.audience ?? (version === '2.0' ? clientId : `api://chat.twake.test/${clientId}`),
			iss: version === '2.0' ? makeTokenIssuer(tenantId) : `https://sts.windows.net/${tenantId}/`,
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
		const namedKey =
			request.signedBy === 'microsoft_for_another_tenant' ? this.#otherTenantKey : this.#signingKey;
		const key = request.signedBy === 'stranger' ? this.#strangerKey : namedKey;
		return new SignJWT(claims)
			.setProtectedHeader({ alg: 'RS256', typ: 'JWT', kid: namedKey.kid })
			.sign(key.privateKey);
	}
}

// "The activity type must be declared in the Teams app manifest", and the parameters are "defined in
// the activity feed entry corresponding to activityType" there (userTeamwork:
// sendActivityNotification, updated 2025-11-08, read 2026-12-26).
function findUndeclared(
	{ activityType, templateParameters }: ActivityNotificationRequest,
	installed: readonly InstalledActivityType[]
): ActivityNotificationFault | null {
	const declared = installed.find(({ type }) => type === activityType);
	const isDeclared =
		declared !== undefined &&
		templateParameters.every(({ name }) => declared.templateText.includes(`{${name}}`));
	return isDeclared ? null : { kind: 'undeclared' };
}

// Microsoft's published keys carry no alg, as the test tenant's key set showed on 2026-12-16.
function makeSigningKey(tenantId: string): SigningKey {
	const kid = randomUUID();
	const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2_048 });
	return {
		kid,
		privateKey,
		publicJwk: {
			...publicKey.export({ format: 'jwk' }),
			kid,
			use: 'sig',
			issuer: makeTokenIssuer(tenantId)
		}
	};
}

export interface TeamsAppSimulatorAdapterDeps {
	readonly microsoft: SimulatedMicrosoftForTeamsApp;
	readonly client: MicrosoftClient;
	// The tenant that registers the Teams app's Microsoft Entra app.
	readonly appTenantId: string;
	// The simulator's control surface, where the adapter reads the key set as the Graph adapter reads
	// Microsoft's, so that tests go through the same reads and their failures.
	readonly controlSurfaceUrl: string;
	readonly logger: Logger;
}

export function makeTeamsAppSimulatorAdapter({
	microsoft,
	client,
	appTenantId,
	controlSurfaceUrl,
	logger
}: TeamsAppSimulatorAdapterDeps): TeamsAppAdapter {
	const fetchAppToken = makeAppTokenSource(async (tenantId) => {
		if (!microsoft.isHealthy) return { ok: false, failure: 'TRANSIENT' };
		const granted = microsoft.grantClientCredentials(tenantId, client);
		if (!granted.ok) {
			const { status, error } = granted;
			return toAppTokenFailure({ kind: 'answered', status, ...PLAIN_ANSWER, code: error });
		}
		const { accessToken, lifetimeSeconds } = granted;
		return { ok: true, value: { accessToken, lifetimeMs: lifetimeSeconds * 1_000 } };
	});
	const keys = makeSigningKeys(controlSurfaceUrl, logger);
	return {
		checkHealth: () => checkAppToken(fetchAppToken, appTenantId),
		verifyTeamsToken: (token) => verifyTeamsToken(token, keys, client.clientId),
		sendActivityNotification: async (recipient, request) => {
			const token = await fetchAppToken(recipient.tenantId);
			if (!token.ok) return token;
			// Microsoft that does not answer takes nothing, whatever token the service holds.
			if (!microsoft.isHealthy) return { ok: false, failure: 'TRANSIENT' };
			const fault = await microsoft.receiveActivityNotification(recipient, request);
			return fault === null
				? { ok: true, value: null }
				: toActivityNotificationFailure(makeFaultFailure(fault));
		}
	};
}

// A fault as Graph's answer reads, which names no challenge, nor any wait but a 429's, or as no
// answer at all.
function makeFaultFailure(fault: ActivityNotificationFault): CallFailure {
	switch (fault.kind) {
		case 'forbidden':
			return { kind: 'answered', status: 403, ...PLAIN_ANSWER };
		case 'not_found':
			return { kind: 'answered', status: 404, ...PLAIN_ANSWER };
		case 'rate_limited': {
			const { retryAfterSeconds } = fault;
			const retryAfterMs = retryAfterSeconds === null ? null : retryAfterSeconds * 1_000;
			return { kind: 'answered', status: 429, ...PLAIN_ANSWER, retryAfterMs };
		}
		case 'unavailable':
			return { kind: 'answered', status: 503, ...PLAIN_ANSWER };
		case 'unanswered':
			return { kind: 'unanswered' };
		// Graph names BadRequest for a type that the manifest lacks (Microsoft Q&A, question 543969,
		// 2021-09-08, read 2026-12-26). That its status is 400, and that a parameter gets the same
		// answer, are inferences.
		case 'undeclared':
			return { kind: 'answered', status: 400, ...PLAIN_ANSWER, code: 'BadRequest' };
	}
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
	app.put('/_control/tenants-without-app', async (request, reply) => {
		const parsed = tenantsWithoutApp.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected tenantIds' });
		microsoft.setTenantsWithoutApp(parsed.data.tenantIds);
		return reply.code(204).send();
	});
	app.put('/_control/delay', async (request, reply) => {
		const parsed = delay.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected ms' });
		microsoft.setDelay(parsed.data.ms, parsed.data.tenantId);
		return reply.code(204).send();
	});
	app.post('/_control/faults', async (request, reply) => {
		const parsed = scriptedFaults.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected faults' });
		microsoft.scriptFaults(parsed.data.faults);
		return reply.code(204).send();
	});
	app.put('/_control/installed-activity-types', async (request, reply) => {
		const parsed = installedActivityTypes.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected activityTypes' });
		microsoft.setInstalledActivityTypes(parsed.data.activityTypes);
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
	// Microsoft's jwks_uri; a Microsoft that stopped answering answers an error.
	app.get(SIGNING_KEYS_PATH, async (_request, reply) => {
		if (!microsoft.isHealthy) return reply.code(503).send();
		return microsoft.signingKeys;
	});
	return app;
}
