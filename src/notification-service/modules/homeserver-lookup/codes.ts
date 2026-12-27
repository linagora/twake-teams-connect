import { and, eq, gt, lte, sql } from 'drizzle-orm';

import { hashToken, makeRandomToken } from '../../../infra/crypto.js';
import type { DatabaseHandle } from '../../../infra/db.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { signInCodes } from './schema.js';

// Ten minutes: the window opens right after the tab got the code, and the sign-in in it may be
// started over (spec #495, "Where the homeserver is"). By the database's clock, which stamps each.
const OLDEST_VALID = sql`now() - interval '10 minutes'`;

// A new sign-in code of the home tenant, whose hash alone is stored; null when the registry no
// longer holds the tenant.
export async function makeSignInCode(
	database: DatabaseHandle,
	registry: TenantRegistry,
	tenantId: string
): Promise<string | null> {
	const code = makeRandomToken();
	return database.db.transaction(async (tx) => {
		if (!(await registry.holdTenant(tx, tenantId))) return null;
		await tx.insert(signInCodes).values({ codeHash: hashToken(code), tenantId });
		return code;
	});
}

// The home tenant a sign-in code was made for; null for one that has expired, or that is unknown.
export async function findTenantOfCode(
	database: DatabaseHandle,
	code: string
): Promise<string | null> {
	const [held] = await database.db
		.select({ tenantId: signInCodes.tenantId })
		.from(signInCodes)
		.where(and(eq(signInCodes.codeHash, hashToken(code)), gt(signInCodes.madeAt, OLDEST_VALID)));
	return held?.tenantId ?? null;
}

export async function purgeSignInCodes(database: DatabaseHandle): Promise<void> {
	await database.db.delete(signInCodes).where(lte(signInCodes.madeAt, OLDEST_VALID));
}
