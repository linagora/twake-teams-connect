import { randomBytes, randomUUID } from 'node:crypto';

import type { MicrosoftClient } from '../../config.js';
import { makeCodeChallenge, SIGN_IN_SCOPES, type TeamsUserType } from '../port.js';

const CODE_LIFETIME_MS = 5 * 60_000;

// The bridge's app registration, as the simulated tenants know it.
export interface SimulatedApp extends MicrosoftClient {
	readonly redirectUri: string;
}

export interface SimulatedTenant {
	readonly id: string;
	readonly name: string;
}

export interface SimulatedUser {
	readonly id: string;
	readonly tenantId: string;
	readonly type: TeamsUserType;
	readonly email: string;
}

export interface NewUser {
	readonly email: string;
	readonly type: TeamsUserType;
}

export interface CodeRedemption extends MicrosoftClient {
	readonly code: string;
	readonly codeVerifier: string;
	readonly redirectUri: string;
}

export type SignInOutcome =
	| { readonly ok: true; readonly redirectTo: string }
	| { readonly ok: false; readonly problem: string };

export type RedemptionOutcome =
	| { readonly ok: true; readonly accessToken: string; readonly refreshToken: string }
	| { readonly ok: false; readonly error: 'invalid_client' | 'invalid_grant' };

interface IssuedCode {
	readonly user: SimulatedUser;
	readonly clientId: string;
	readonly redirectUri: string;
	readonly codeChallenge: string;
	readonly expiresAt: number;
}

// Microsoft as the simulator plays it, in memory: tenants with their members and guest accounts,
// the sign-in page's decisions, the token endpoint and the account each access token reads.
export class SimulatedMicrosoft {
	readonly #app: SimulatedApp;
	readonly #tenants: ReadonlyMap<string, SimulatedTenant>;
	readonly #users: SimulatedUser[] = [];
	readonly #codes = new Map<string, IssuedCode>();
	readonly #accessTokens = new Map<string, SimulatedUser>();
	readonly #refreshTokens = new Map<string, SimulatedUser>();
	#healthy = true;

	constructor(app: SimulatedApp, tenants: readonly SimulatedTenant[]) {
		this.#app = app;
		this.#tenants = new Map(tenants.map((tenant) => [tenant.id, tenant]));
	}

	get isHealthy(): boolean {
		return this.#healthy;
	}

	setHealthy(healthy: boolean): void {
		this.#healthy = healthy;
	}

	findTenant(tenantId: string): SimulatedTenant | null {
		return this.#tenants.get(tenantId) ?? null;
	}

	addUser(tenantId: string, user: NewUser): SimulatedUser | null {
		if (!this.#tenants.has(tenantId)) return null;
		const added = { id: randomUUID(), tenantId, type: user.type, email: user.email };
		this.#users.push(added);
		return added;
	}

	// What is wrong with an authorization request the sign-in page receives, or null.
	findRequestProblem(tenantId: string, request: URLSearchParams): string | null {
		if (!this.#tenants.has(tenantId)) return 'unknown tenant';
		if (request.get('client_id') !== this.#app.clientId) return 'unknown client';
		if (request.get('redirect_uri') !== this.#app.redirectUri) return 'unregistered redirect URI';
		if (request.get('response_type') !== 'code') return 'unsupported response type';
		if (request.get('code_challenge_method') !== 'S256') return 'no S256 code challenge';
		if ((request.get('code_challenge') ?? '') === '') return 'no code challenge';
		if ((request.get('state') ?? '') === '') return 'no state';
		const scopes = new Set((request.get('scope') ?? '').split(' '));
		if (SIGN_IN_SCOPES.some((scope) => !scopes.has(scope))) return 'missing scopes';
		return null;
	}

	signIn(tenantId: string, request: URLSearchParams, email: string): SignInOutcome {
		const problem = this.findRequestProblem(tenantId, request);
		if (problem !== null) return { ok: false, problem };
		const user = this.#users.find(
			(candidate) =>
				candidate.tenantId === tenantId && candidate.email.toLowerCase() === email.toLowerCase()
		);
		if (user === undefined) return { ok: false, problem: 'unknown account' };
		const code = randomBytes(32).toString('base64url');
		this.#codes.set(code, {
			user,
			clientId: this.#app.clientId,
			redirectUri: this.#app.redirectUri,
			codeChallenge: request.get('code_challenge') ?? '',
			expiresAt: Date.now() + CODE_LIFETIME_MS
		});
		const redirect = new URL(this.#app.redirectUri);
		redirect.search = new URLSearchParams({ code, state: request.get('state') ?? '' }).toString();
		return { ok: true, redirectTo: redirect.toString() };
	}

	// The token endpoint. A code redeems once. It holds the tenant it was issued for, whichever
	// tenant's endpoint receives it, so that the bridge's own check of the tenant is what refuses
	// an account of another tenant.
	redeemCode(redemption: CodeRedemption): RedemptionOutcome {
		if (
			redemption.clientId !== this.#app.clientId ||
			redemption.clientSecret !== this.#app.clientSecret
		) {
			return { ok: false, error: 'invalid_client' };
		}
		const issued = this.#codes.get(redemption.code);
		this.#codes.delete(redemption.code);
		if (
			issued === undefined ||
			issued.expiresAt < Date.now() ||
			issued.clientId !== redemption.clientId ||
			issued.redirectUri !== redemption.redirectUri ||
			issued.codeChallenge !== makeCodeChallenge(redemption.codeVerifier)
		) {
			return { ok: false, error: 'invalid_grant' };
		}
		const accessToken = randomBytes(32).toString('base64url');
		const refreshToken = randomBytes(32).toString('base64url');
		this.#accessTokens.set(accessToken, issued.user);
		this.#refreshTokens.set(refreshToken, issued.user);
		return { ok: true, accessToken, refreshToken };
	}

	findAccount(accessToken: string): SimulatedUser | null {
		return this.#accessTokens.get(accessToken) ?? null;
	}

	// Every token issued, for tests to hide them as canaries.
	listIssuedTokens(): string[] {
		return [...this.#accessTokens.keys(), ...this.#refreshTokens.keys()];
	}
}
