import { z } from 'zod';

import type { Homeserver } from '../config.js';

// Long enough for a homeserver under load, short enough that the tab's request does not hang.
const USERINFO_TIMEOUT_MS = 10_000;

const userInfo = z.object({ sub: z.string() });

// The Matrix user an OpenID token belongs to, as the homeserver vouches; REFUSED when it vouches
// for none, or for a user of another server; TRANSIENT when it did not answer as the endpoint does,
// with the status it gave, if any.
export type OpenIdVerdict =
	| { readonly ok: true; readonly matrixUserId: string }
	| { readonly ok: false; readonly failure: 'REFUSED' }
	| { readonly ok: false; readonly failure: 'TRANSIENT'; readonly status: number | null };

// Asks the sponsor's homeserver, and no other, whose an OpenID token is. The userinfo endpoint
// answers the token's owner as sub, or 401 for a token it does not know or that expired, and the
// caller "MUST validate that the returned user ID is on the server they called" (Matrix
// Server-Server API v1.19, read 2026-12-16).
export async function fetchOpenIdTokenOwner(
	homeserver: Homeserver,
	token: string
): Promise<OpenIdVerdict> {
	const url = new URL('/_matrix/federation/v1/openid/userinfo', homeserver.url);
	url.searchParams.set('access_token', token);
	let response: Response;
	try {
		response = await fetch(url, { signal: AbortSignal.timeout(USERINFO_TIMEOUT_MS) });
	} catch {
		return { ok: false, failure: 'TRANSIENT', status: null };
	}
	if (response.status === 401) return { ok: false, failure: 'REFUSED' };
	const answer = response.ok ? userInfo.safeParse(await response.json().catch(() => null)) : null;
	if (answer?.success !== true) return { ok: false, failure: 'TRANSIENT', status: response.status };
	const matrixUserId = answer.data.sub;
	if (findServerName(matrixUserId) !== homeserver.name) return { ok: false, failure: 'REFUSED' };
	return { ok: true, matrixUserId };
}

// The server name of a Matrix user id, after the first colon, or null for what is not one.
function findServerName(userId: string): string | null {
	const colon = userId.indexOf(':');
	return userId.startsWith('@') && colon > 1 ? userId.slice(colon + 1) : null;
}
