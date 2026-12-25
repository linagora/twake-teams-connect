import { and, eq, ne } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { isBridgeGoing } from '../bridges/store.js';
import { bridges, tenantAccounts } from '../schema.js';
import { listPeopleOfTenant, type RecordedAccount } from './changes.js';

// Whether another live bridge of the platform still names the account in the tenant. The LINAGORA app has
// one enterprise application in a tenant, whichever bridge connected it, so that its assignment serves every
// bridge that names the account there: removing it for one would cut the others. The account is named where
// another bridge's allowlist carries, for the tenant, the address that this bridge recorded it at, or the
// address that the other bridge's own record gives the same account: one may name its mail, and the other its
// user principal name. A bridge that is being deleted names no one. It is read as it stands, and nothing is
// recorded of it: the answer is computed at each session, just before each removal, so that an account that
// nobody else names later is removed by the session that follows.
export async function isAccountNamedElsewhere(
	database: DatabaseHandle,
	bridgeId: string,
	tenantId: string,
	account: Pick<RecordedAccount, 'accountId' | 'address'>
): Promise<boolean> {
	const others = (
		await database.db
			.select({
				id: bridges.id,
				state: bridges.state,
				tenants: bridges.tenants,
				allowlist: bridges.allowlist
			})
			.from(bridges)
			.where(ne(bridges.id, bridgeId))
	).filter(({ state }) => !isBridgeGoing(state));
	if (others.length === 0) return false;
	const recorded = await database.db
		.select({ bridgeId: tenantAccounts.bridgeId, address: tenantAccounts.address })
		.from(tenantAccounts)
		.where(
			and(
				eq(tenantAccounts.tenantId, tenantId),
				eq(tenantAccounts.accountId, account.accountId),
				ne(tenantAccounts.bridgeId, bridgeId)
			)
		);
	return others.some((other) => {
		const named = new Set(
			listPeopleOfTenant(other, tenantId).map(({ email }) => email.toLowerCase())
		);
		return [
			account.address,
			...recorded.filter((row) => row.bridgeId === other.id).map(({ address }) => address)
		].some((address) => named.has(address));
	});
}
