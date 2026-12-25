import { and, count, eq, sql } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { makeLiveBridgeCondition } from '../bridges/store.js';
import { tenantAccounts } from '../schema.js';
import type { SetupTarget } from './setups.js';

// What a tenant's setup keeps of the accounts that the people of the allowlist have in it: which account
// it is, for which person and address, whether the setup made it, and when the setup saw it assigned to
// the LINAGORA app. A later session finishes what the allowlist asks for from it, and offers the deletion
// of only the accounts that a setup made. It is kept by the account, so that an address that changed in
// the allowlist leaves the account that the earlier address led to on record.

export interface AccountRecord {
	readonly accountId: string;
	readonly matrixUserId: string;
	readonly address: string;
	readonly isCreated: boolean;
}

// The account that a setup found for the person's address, or made for it. An account that an earlier
// setup made stays recorded as made by it, where a later one finds it by its address. Nothing is written
// for a bridge that is being deleted or is: the statement checks it, since a write that comes after the
// deletion has erased these rows would put them back.
export async function saveTenantAccount(
	database: DatabaseHandle,
	target: SetupTarget,
	account: AccountRecord
): Promise<void> {
	await database.db.execute(sql`
		insert into ${tenantAccounts} (bridge_id, tenant_id, account_id, matrix_user_id, address, created_by_setup)
		select ${target.bridgeId}::text, ${target.tenantId}::uuid, ${account.accountId}::text,
			${account.matrixUserId}::text, ${account.address.toLowerCase()}::text, ${account.isCreated}::boolean
		where ${makeLiveBridgeCondition(target.bridgeId)}
		on conflict (bridge_id, tenant_id, account_id) do update set
			matrix_user_id = excluded.matrix_user_id,
			address = excluded.address,
			created_by_setup = ${tenantAccounts.createdBySetup} or excluded.created_by_setup,
			updated_at = now()
	`);
}

// The setup assigned the account to the app, or found it assigned.
export async function markTenantAccountAssigned(
	database: DatabaseHandle,
	target: SetupTarget,
	accountId: string
): Promise<void> {
	await database.db
		.update(tenantAccounts)
		.set({ assignedAt: new Date(), updatedAt: new Date() })
		.where(
			and(
				eq(tenantAccounts.bridgeId, target.bridgeId),
				eq(tenantAccounts.tenantId, target.tenantId),
				eq(tenantAccounts.accountId, accountId)
			)
		);
}

// The setup removed the account's assignment to the app: the account no longer counts as assigned, so
// that its person, if the allowlist names them again, waits for the next session to assign it. The
// record of the account stays, with whether the setup made it.
export async function markTenantAccountUnassigned(
	database: DatabaseHandle,
	target: SetupTarget,
	accountId: string
): Promise<void> {
	await database.db
		.update(tenantAccounts)
		.set({ assignedAt: null, updatedAt: new Date() })
		.where(
			and(
				eq(tenantAccounts.bridgeId, target.bridgeId),
				eq(tenantAccounts.tenantId, target.tenantId),
				eq(tenantAccounts.accountId, accountId)
			)
		);
}

// How many accounts the setups of the bridge made in the tenant, which the records tell: an account that a
// tenant admin deleted by hand is none that they know of. A disconnection of the tenant leaves them in place.
export async function countTenantAccountsMade(
	database: DatabaseHandle,
	target: SetupTarget
): Promise<number> {
	const [made] = await database.db
		.select({ made: count() })
		.from(tenantAccounts)
		.where(
			and(
				eq(tenantAccounts.bridgeId, target.bridgeId),
				eq(tenantAccounts.tenantId, target.tenantId),
				eq(tenantAccounts.createdBySetup, true)
			)
		);
	return made?.made ?? 0;
}

// The setup deleted the account from the tenant: its record goes with it, so that a person put back later
// is invited as a new person, and no record says that the account exists.
export async function deleteTenantAccount(
	database: DatabaseHandle,
	target: SetupTarget,
	accountId: string
): Promise<void> {
	await database.db
		.delete(tenantAccounts)
		.where(
			and(
				eq(tenantAccounts.bridgeId, target.bridgeId),
				eq(tenantAccounts.tenantId, target.tenantId),
				eq(tenantAccounts.accountId, accountId)
			)
		);
}
