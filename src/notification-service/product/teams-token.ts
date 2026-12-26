import {
	decodeJwt,
	errors,
	jwtVerify,
	type JWTPayload,
	type JWTVerifyGetKey,
	type RemoteJWKSet
} from 'jose';
import { z } from 'zod';

import { AUTHORITY_URL } from '../../product/graph/client.js';
import type { TeamsTokenCheck, TeamsTokenVerdict } from './port.js';

// The scope the Twake Chat tab asks Teams' single sign-on for, which the Teams app's Microsoft Entra
// app exposes; an API checks the scope of a user's token (Secure applications and APIs by
// validating claims, updated 2026-12-05, read 2026-12-16).
export const TEAMS_TOKEN_SCOPE = 'access_as_user';

// How far Microsoft's clock and the service's may drift apart.
const CLOCK_TOLERANCE_SECONDS = 60;

// The checks of claims jose makes, by the claim that failed.
const CLAIM_CHECKS: Readonly<Record<string, TeamsTokenCheck>> = {
	iss: 'issuer',
	aud: 'audience',
	exp: 'lifetime',
	nbf: 'lifetime',
	iat: 'lifetime'
};

// What stands for a tenant's id in the issuer of a key that serves every tenant.
export const TENANT_PLACEHOLDER = '{tenantid}';

// A tab's single sign-on token, checked as either adapter does, with Microsoft's keys or the
// simulator's, for the client id of the Teams app's Microsoft Entra app. Teams' single sign-on sets
// the app's requestedAccessTokenVersion to 2 (Register your tab app in Microsoft Entra ID, updated
// 2026-11-03), and a v2.0 token comes from https://login.microsoftonline.com/{tenant}/v2.0 for the
// client id of the app (Access tokens in the Microsoft identity platform, and Secure applications
// and APIs by validating claims, both updated 2026-12-05, read 2026-12-16): a v1.0 token, from
// another issuer, is refused. Any tenant's token comes from the issuer of the tenant that its own
// tid claim names, signed with a key of that issuer (the same two pages, read 2026-12-26). Microsoft
// signs with RS256, as the test tenant's OpenID configuration listed on 2026-12-16.
export async function verifyTeamsToken(
	token: string,
	keys: RemoteJWKSet,
	clientId: string
): Promise<TeamsTokenVerdict> {
	let tenantId: string;
	let payload: JWTPayload;
	try {
		const claimedTenantId = z.guid().safeParse(decodeJwt(token)['tid']);
		if (!claimedTenantId.success) return makeRefusal('tenant');
		tenantId = claimedTenantId.data.toLowerCase();
		({ payload } = await jwtVerify(token, makeKeysOfTenant(keys, tenantId), {
			algorithms: ['RS256'],
			issuer: makeTokenIssuer(tenantId),
			audience: clientId,
			requiredClaims: ['exp'],
			clockTolerance: CLOCK_TOLERANCE_SECONDS
		}));
	} catch (error: unknown) {
		return computeFailureVerdict(error);
	}
	const teamsUserId = z.guid().safeParse(payload['oid']);
	if (!teamsUserId.success) return makeRefusal('user');
	const scopes = typeof payload['scp'] === 'string' ? payload['scp'].split(' ') : [];
	if (!scopes.includes(TEAMS_TOKEN_SCOPE)) return makeRefusal('scope');
	return { ok: true, teamsUser: { tenantId, teamsUserId: teamsUserId.data.toLowerCase() } };
}

// The issuer of a tenant's v2.0 tokens.
export function makeTokenIssuer(tenantId: string): string {
	return `${AUTHORITY_URL}/${tenantId}/v2.0`;
}

const publishedKey = z.object({ issuer: z.string().optional() });

// Microsoft's keys, but for those of another issuer: "Keys that have a templated issuer value ...
// should only be used when the iss claim in the token matches this value after substituting the tid
// claim in the token for the {tenantid} placeholder", and one with a tenant's id only for that
// tenant's tokens (Access tokens in the Microsoft identity platform, updated 2026-12-05, read
// 2026-12-26). A key that names no issuer serves any.
function makeKeysOfTenant(keys: RemoteJWKSet, tenantId: string): JWTVerifyGetKey {
	return async (header, token) => {
		const key = await keys(header, token);
		const published = publishedKey.safeParse(
			keys.jwks()?.keys.find(({ kid }) => kid === header.kid)
		);
		const issuer = makeTokenIssuer(tenantId);
		if (
			!published.success ||
			(published.data.issuer ?? issuer).replace(TENANT_PLACEHOLDER, tenantId) !== issuer
		) {
			throw new errors.JWKSNoMatchingKey();
		}
		return key;
	};
}

// A token jose refused for what it holds or for its signature. Anything else is not the token's
// fault: Microsoft's keys that did not come, as when its endpoint answers an error, for which jose
// throws a bare JOSEError, or keys jose could not read.
function computeFailureVerdict(error: unknown): TeamsTokenVerdict {
	if (error instanceof errors.JWTClaimValidationFailed || error instanceof errors.JWTExpired) {
		return makeRefusal(CLAIM_CHECKS[error.claim] ?? 'form');
	}
	if (
		error instanceof errors.JWSSignatureVerificationFailed ||
		error instanceof errors.JWKSNoMatchingKey ||
		error instanceof errors.JWKSMultipleMatchingKeys
	) {
		return makeRefusal('signature');
	}
	if (
		error instanceof errors.JWSInvalid ||
		error instanceof errors.JWTInvalid ||
		error instanceof errors.JOSEAlgNotAllowed ||
		error instanceof errors.JOSENotSupported
	) {
		return makeRefusal('form');
	}
	return { ok: false, failure: 'TRANSIENT' };
}

function makeRefusal(check: TeamsTokenCheck): TeamsTokenVerdict {
	return { ok: false, failure: 'REFUSED', check };
}
