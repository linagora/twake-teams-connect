import { hashToken } from '../../infra/crypto.js';
import type { Identity } from './identity.js';
import type { Revocations } from './revocations.js';
import type { SsoClient } from './sso.js';

// An access token the SSO vouched for is trusted this long, or until it ends if that comes first:
// the console's first calls come together with a fresh token, and the SSO is asked about it once.
// What the console revoked is not part of that trust: it is read at each call.
const TRUST_MS = 60_000;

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
	// Calls for one token that come together share one check.
	const checking = new Map<string, Promise<Identity | null>>();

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
		const key = hashToken(accessToken);
		// A token its person signed out with is not asked about at the SSO again.
		if (await deps.revocations.isTokenRevoked(key)) return null;
		const identity = await findIdentity(key, accessToken);
		if (identity === null) return null;
		return (await deps.revocations.isSessionRevoked(identity.sessionId)) ? null : identity;
	};
}
