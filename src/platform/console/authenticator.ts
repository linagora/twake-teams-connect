import { hashToken } from '../../infra/crypto.js';
import type { Identity } from './identity.js';
import type { Revocations } from './revocations.js';
import type { SsoClient } from './sso.js';

// An access token the SSO vouched for is trusted this long, or until it ends if that comes first:
// the console's first calls come together with a fresh token, and the SSO is asked about it once.
// What the console revoked is not part of that trust: it is read at each call.
const TRUST_MS = 60_000;

// A token that the SSO refused is not asked about again this long, whoever sends it: a caller who
// repeats one costs the SSO and the database one check, not one for each call.
const REFUSED_FOR_MS = 30_000;
// The refused tokens held at once, by hash. Past it the oldest are forgotten, so that a caller who
// sends a new token each time costs the memory a bounded amount.
export const MOST_REFUSED_TOKENS = 10_000;

// What an access token can be at all, as RFC 6750 writes a bearer token (`b64token`), as long as
// 8192 characters: the SSO's tokens are opaque strings or JSON web tokens, which fit. Whatever else
// a caller sends is no token of it, and costs no call to it.
const MOST_ACCESS_TOKEN_CHARACTERS = 8_192;
const ACCESS_TOKEN_SHAPE = /^[A-Za-z0-9\-._~+/]+=*$/;

export function isPossibleAccessToken(value: string): boolean {
	return value.length <= MOST_ACCESS_TOKEN_CHARACTERS && ACCESS_TOKEN_SHAPE.test(value);
}

// The person an access token stands for, or null when the SSO does not vouch for it, or the console
// revoked it, or its session.
export type Authenticate = (accessToken: string) => Promise<Identity | null>;

export interface AuthenticatorDeps {
	readonly sso: SsoClient;
	readonly revocations: Revocations;
}

export function makeAuthenticator(deps: AuthenticatorDeps): Authenticate {
	// Keyed by the token's hash, so that no token stays in memory.
	const trusted = new Map<string, { readonly identity: Identity; readonly until: number }>();
	// The tokens the SSO refused, by hash, with the time they are forgotten at. Each is kept for the
	// same time, so that the map's order is the order they end in.
	const refused = new Map<string, number>();
	// Calls for one token that come together share one check.
	const checking = new Map<string, Promise<Identity | null>>();

	const isRefusedLately = (key: string, at: number): boolean => {
		for (const [oldest, until] of refused) {
			if (until > at) break;
			refused.delete(oldest);
		}
		return refused.has(key);
	};
	const rememberRefusal = (key: string, at: number): void => {
		refused.delete(key);
		refused.set(key, at + REFUSED_FOR_MS);
		for (const oldest of refused.keys()) {
			if (refused.size <= MOST_REFUSED_TOKENS) break;
			refused.delete(oldest);
		}
	};

	const check = (key: string, accessToken: string): Promise<Identity | null> => {
		let lookup = checking.get(key);
		if (lookup === undefined) {
			lookup = deps.sso.fetchIdentity(accessToken).finally(() => {
				checking.delete(key);
			});
			checking.set(key, lookup);
		}
		return lookup;
	};
	const forgetEnded = (at: number): void => {
		// Not in order of end: a token near its end can follow a fresher one.
		for (const [key, entry] of trusted) {
			if (entry.until <= at) trusted.delete(key);
		}
	};
	const findIdentity = async (key: string, accessToken: string): Promise<Identity | null> => {
		const at = Date.now();
		const entry = trusted.get(key);
		if (entry !== undefined && entry.until > at) return entry.identity;
		trusted.delete(key);
		const identity = await check(key, accessToken);
		if (identity === null) return null;
		forgetEnded(at);
		trusted.set(key, {
			identity,
			until: Math.min(identity.expiresAt.getTime(), at + TRUST_MS)
		});
		return identity;
	};

	return async (accessToken) => {
		if (!isPossibleAccessToken(accessToken)) return null;
		const key = hashToken(accessToken);
		if (isRefusedLately(key, Date.now())) return null;
		// A token its person signed out with is not asked about at the SSO again.
		if (await deps.revocations.isTokenRevoked(key)) return null;
		const identity = await findIdentity(key, accessToken);
		if (identity === null) {
			// Only the SSO's verdict is kept: an SSO that does not answer throws, and is asked again.
			rememberRefusal(key, Date.now());
			return null;
		}
		return (await deps.revocations.isSessionRevoked(identity.sessionId)) ? null : identity;
	};
}
