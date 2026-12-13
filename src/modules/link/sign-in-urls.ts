import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import { makeUrlUnder } from '../../infra/url.js';
import { signInUrls } from './schema.js';

// Whose sign-in URL it is, for which tenant, and the direct chat where the bridge bot confirms the
// link.
export interface SignInUrlOwner {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly roomId: string;
}

// Stores a new sign-in URL, of which the database keeps the token's hash only, and returns it.
export async function saveSignInUrl(
	tx: DatabaseTransaction,
	publicUrl: string,
	owner: SignInUrlOwner
): Promise<string> {
	const token = makeRandomToken();
	await tx.insert(signInUrls).values({ tokenHash: hashToken(token), ...owner });
	return makeUrlUnder(publicUrl, `signin/${token}`).toString();
}
