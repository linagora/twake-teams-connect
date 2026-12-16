import { randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { MicrosoftClient } from '../../config.js';
import { makeServer } from '../../infra/http.js';
import { checkAppToken, makeAppTokenSource } from './app-token.js';
import type { TeamsAppAdapter } from './port.js';

// About as long as Microsoft's app-only tokens last.
const DEFAULT_TOKEN_LIFETIME_SECONDS = 3_600;

const health = z.object({ healthy: z.boolean() });
const clientRejected = z.object({ rejected: z.boolean() });
const tokenLifetime = z.object({ seconds: z.number().int().positive() });

export type ClientCredentialsGrant =
	| { readonly ok: true; readonly accessToken: string; readonly lifetimeSeconds: number }
	| { readonly ok: false; readonly error: 'invalid_client' };

// A token the endpoint issued, and the tenant at whose authority it was asked.
export interface IssuedToken {
	readonly tenantId: string;
	readonly token: string;
}

// Microsoft as the simulator plays it for the Teams app, in memory: its token endpoint grants the
// Teams app's Microsoft Entra app an app-only token, unless a test made it reject the app's
// credentials, as when the client secret expired, or made Microsoft stop answering for a while.
export class SimulatedMicrosoftForTeamsApp {
	readonly #app: MicrosoftClient;
	readonly #issuedTokens: IssuedToken[] = [];
	#isHealthy = true;
	#isClientRejected = false;
	#tokenLifetimeSeconds = DEFAULT_TOKEN_LIFETIME_SECONDS;

	constructor(app: MicrosoftClient) {
		this.#app = app;
	}

	get isHealthy(): boolean {
		return this.#isHealthy;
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

	// The token endpoint's client credentials grant, at a tenant's authority.
	grantClientCredentials(tenantId: string, client: MicrosoftClient): ClientCredentialsGrant {
		const isApp =
			client.clientId === this.#app.clientId && client.clientSecret === this.#app.clientSecret;
		if (this.#isClientRejected || !isApp) return { ok: false, error: 'invalid_client' };
		const accessToken = randomBytes(32).toString('base64url');
		this.#issuedTokens.push({ tenantId, token: accessToken });
		return { ok: true, accessToken, lifetimeSeconds: this.#tokenLifetimeSeconds };
	}
}

export interface TeamsAppSimulatorAdapterDeps {
	readonly microsoft: SimulatedMicrosoftForTeamsApp;
	readonly client: MicrosoftClient;
	readonly homeTenantId: string;
}

export function makeTeamsAppSimulatorAdapter({
	microsoft,
	client,
	homeTenantId
}: TeamsAppSimulatorAdapterDeps): TeamsAppAdapter {
	const fetchAppToken = makeAppTokenSource(async () => {
		if (!microsoft.isHealthy) return { ok: false, failure: 'TRANSIENT' };
		const granted = microsoft.grantClientCredentials(homeTenantId, client);
		if (!granted.ok) return { ok: false, failure: 'CREDENTIALS_REJECTED' };
		const { accessToken, lifetimeSeconds } = granted;
		return { ok: true, value: { accessToken, lifetimeMs: lifetimeSeconds * 1_000 } };
	});
	return { checkHealth: () => checkAppToken(fetchAppToken) };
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
	app.put('/_control/token-lifetime', async (request, reply) => {
		const parsed = tokenLifetime.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected seconds' });
		microsoft.setTokenLifetime(parsed.data.seconds);
		return reply.code(204).send();
	});
	app.get('/_control/tokens', async () => ({ tokens: microsoft.listIssuedTokens() }));
	return app;
}
