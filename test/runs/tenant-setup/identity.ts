import { z } from 'zod';

import { isGuid } from './scrub.js';

// Who signed in, as the ID token of the token answer says: the tenant the account signed in to
// (`tid`) and the account's object id (`oid`), which "Microsoft Graph returns ... as the `id`
// property for a user account" (Microsoft identity platform ID token claims reference, updated
// 2026-12-05, read 2026-12-22). The token carries `oid` to an app that asked for the `profile` scope
// besides `openid`.
//
// An ID token is meant for the client that asked for it, so the run may read it, and it keeps these
// two ids and none of the other claims, which name the person. It does not validate the token: it
// has it straight from the token endpoint, over TLS, in answer to a request it signed itself, in
// the authorization code flow that carries no ID token through the browser. Microsoft says of a
// public client, which gets its token the same way, that it does not "benefit from validating ID
// tokens because the application communicates directly with the IDP where SSL protection ensures the
// ID tokens are valid" (Access tokens in the Microsoft identity platform, updated 2026-12-17, read
// 2026-12-22). The run never reads an access token: the same page asks clients to treat it as an
// opaque string, and says that a token for a Microsoft API may not be a JWT.
export interface Identity {
	readonly tenantId: string | null;
	readonly userId: string | null;
}

const claimsSchema = z.looseObject({
	tid: z.string().optional(),
	oid: z.string().optional()
});

export function readIdentity(idToken: string | undefined): Identity | null {
	const [, payload] = idToken?.split('.') ?? [];
	if (payload === undefined) return null;
	let decoded: unknown;
	try {
		decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
	} catch {
		return null;
	}
	const parsed = claimsSchema.safeParse(decoded);
	if (!parsed.success) return null;
	const { tid, oid } = parsed.data;
	return {
		tenantId: isGuid(tid) ? tid.toLowerCase() : null,
		userId: isGuid(oid) ? oid.toLowerCase() : null
	};
}
