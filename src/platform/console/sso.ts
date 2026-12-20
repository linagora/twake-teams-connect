import { createRemoteJWKSet, jwtVerify } from 'jose';
import * as client from 'openid-client';
import { z } from 'zod';

import type { ConsoleConfig } from '../config.js';
import type { Identity } from './identity.js';

// The platform's side of the console's sign-in, as Twake Pro's back end does it (docs/decisions.md,
// 2026-12-20): the console signs people in from their browsers, and the platform checks each access
// token it gets with the SSO, as the confidential client, and takes the session's end from the
// SSO's back-channel logout.
export interface SsoClient {
	// The person an access token stands for, or null when the SSO does not vouch for it: inactive,
	// expired, not for the console, or without the claims the console needs. It throws when the SSO
	// does not answer as it should, which is no verdict on the token.
	fetchIdentity(accessToken: string): Promise<Identity | null>;
	// The session a logout token ends. It throws unless the SSO signed the token as a back-channel
	// logout of the console's client.
	verifyLogoutToken(logoutToken: string): Promise<string>;
}

// The SSO's answer is read once the server's metadata is known; the platform starts without it, so
// that an SSO that is down keeps no bridge from running.
interface Discovered {
	readonly configuration: client.Configuration;
	readonly issuer: string;
	readonly keys: ReturnType<typeof createRemoteJWKSet>;
}

const DISCOVERY_TIMEOUT_SECONDS = 5;

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';

// The claims the console needs of a person; `name` only shows who they are.
const userinfoSchema = z.object({
	sub: z.string().min(1),
	sid: z.string().min(1),
	email: z.email(),
	name: z.string().min(1).nullish().catch(null)
});

// openid-client encodes the credentials of a Basic authentication, as the standard says, which turns
// "-" into "%2D", and LemonLDAP decodes them only from 2.23. The raw ones work on every version as
// long as the id and the secret hold no "%" nor ":".
function makeRawBasicAuth(clientSecret: string): client.ClientAuth {
	return (_server, { client_id: clientId }, _body, headers) => {
		headers.set('authorization', `Basic ${btoa(`${clientId}:${clientSecret}`)}`);
	};
}

function hasAudience(audience: string | string[] | undefined, expected: string): boolean {
	return Array.isArray(audience) ? audience.includes(expected) : audience === expected;
}

export function makeSsoClient(config: ConsoleConfig): SsoClient {
	let discovery: Promise<Discovered> | null = null;
	const discover = async (): Promise<Discovered> => {
		const issuer = new URL(config.issuer);
		const configuration = await client.discovery(
			issuer,
			config.platformClientId,
			undefined,
			makeRawBasicAuth(config.platformClientSecret),
			{
				timeout: DISCOVERY_TIMEOUT_SECONDS,
				// A fake of the SSO that a test or a local stack runs speaks plain HTTP, which the
				// settings only take on the machine itself.
				execute: issuer.protocol === 'http:' ? [client.allowInsecureRequests] : []
			}
		);
		const metadata = configuration.serverMetadata();
		if (metadata.jwks_uri === undefined) throw new Error('The SSO publishes no keys');
		return {
			configuration,
			issuer: metadata.issuer,
			keys: createRemoteJWKSet(new URL(metadata.jwks_uri))
		};
	};
	// A failed discovery is tried again at the next call, a successful one kept.
	const fetchDiscovered = (): Promise<Discovered> => {
		discovery ??= discover().catch((error: unknown) => {
			discovery = null;
			throw error;
		});
		return discovery;
	};

	return {
		fetchIdentity: async (accessToken) => {
			const { configuration } = await fetchDiscovered();
			const [introspection, userinfo] = await Promise.allSettled([
				client.tokenIntrospection(configuration, accessToken),
				// The subjects are compared below, once both answers are in.
				client.fetchUserInfo(configuration, accessToken, client.skipSubjectCheck)
			]);
			if (introspection.status === 'rejected') throw introspection.reason;
			const token = introspection.value;
			if (
				!token.active ||
				token.exp === undefined ||
				token.exp * 1000 <= Date.now() ||
				!hasAudience(token.aud, config.consoleClientId)
			) {
				return null;
			}
			if (userinfo.status === 'rejected') {
				// The session can end between the two calls.
				if (
					userinfo.reason instanceof client.WWWAuthenticateChallengeError &&
					userinfo.reason.status === 401
				) {
					return null;
				}
				throw userinfo.reason;
			}
			const claims = userinfoSchema.safeParse(userinfo.value);
			if (!claims.success) return null;
			if (token.sub !== undefined && token.sub !== claims.data.sub) return null;
			return {
				subject: claims.data.sub,
				email: claims.data.email,
				name: claims.data.name ?? null,
				sessionId: claims.data.sid,
				expiresAt: new Date(token.exp * 1000)
			};
		},
		verifyLogoutToken: async (logoutToken) => {
			const { issuer, keys } = await fetchDiscovered();
			const { payload } = await jwtVerify(logoutToken, keys, {
				issuer,
				audience: config.consoleClientId,
				requiredClaims: ['iat', 'sid', 'events']
			});
			const events = z.record(z.string(), z.unknown()).safeParse(payload['events']);
			const event = events.success ? events.data[BACKCHANNEL_LOGOUT_EVENT] : undefined;
			const sessionId = payload['sid'];
			if (
				typeof event !== 'object' ||
				event === null ||
				'nonce' in payload ||
				typeof sessionId !== 'string' ||
				sessionId === ''
			) {
				throw new Error('Not a back-channel logout token');
			}
			return sessionId;
		}
	};
}
