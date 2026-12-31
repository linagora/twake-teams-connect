import { and, desc, eq, notInArray } from 'drizzle-orm';

import { hashToken, makeRandomToken } from '../../infra/crypto.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import { makeUrlUnder } from '../../infra/url.js';
import { signInUrls } from './schema.js';

// The sign-in URLs kept of one internal user for one tenant: `link` sends new ones as often as it is
// asked, and each keeps opening sign-ins until the tenant is linked. The older ones no longer do.
export const MOST_SIGN_IN_URLS = 20;

// Whose sign-in URL it is, for which tenant, and the direct chat where the bridge bot confirms the
// link.
export interface SignInUrlOwner {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly roomId: string;
}

// Stores a new sign-in URL, of which the database keeps the token's hash only, in place of the
// oldest past MOST_SIGN_IN_URLS, and returns it.
export async function saveSignInUrl(
	tx: DatabaseTransaction,
	publicUrl: string,
	owner: SignInUrlOwner
): Promise<string> {
	const token = makeRandomToken();
	await tx.insert(signInUrls).values({ tokenHash: hashToken(token), ...owner });
	const isOfOwner = and(
		eq(signInUrls.matrixUserId, owner.matrixUserId),
		eq(signInUrls.tenantId, owner.tenantId)
	);
	const latest = tx
		.select({ tokenHash: signInUrls.tokenHash })
		.from(signInUrls)
		.where(isOfOwner)
		.orderBy(desc(signInUrls.createdAt))
		.limit(MOST_SIGN_IN_URLS);
	await tx.delete(signInUrls).where(and(isOfOwner, notInArray(signInUrls.tokenHash, latest)));
	return makeUrlUnder(publicUrl, `signin/${token}`).toString();
}
