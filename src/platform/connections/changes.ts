import { and, eq, isNotNull } from 'drizzle-orm';

import { allowlistSchema, findDeclaredTenant } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { tenantAccounts } from '../schema.js';

// A change that a tenant set up by a session has waiting, which an update session applies: a person
// whom the allowlist names for the tenant, or whose address changed since, and whose account the setup
// has not recorded assigned, `person added`; or an account that a setup assigned, at an address that no
// entry of the allowlist names for the tenant any more, `person left`, whose assignment the session removes.
// The changes waiting are what the allowlist asks for, less what the setup recorded as done. A person whose
// address changed is both: the account at the earlier address leaves, and the one at the new address is
// added.
export interface WaitingChange {
	readonly kind: 'person added' | 'person left';
	readonly matrixUserId: string;
}

// A person of the allowlist whose entry names a tenant, by their Matrix account and the address that
// their account carries in it.
export interface PersonOfTenant {
	readonly matrixUserId: string;
	readonly email: string;
}

// The people whose allowlist entry names the tenant, in the bridge's allowlist.
export function listPeopleOfTenant(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string
): PersonOfTenant[] {
	const tenants = normalizeTenants(bridge.tenants);
	return allowlistSchema
		.parse(bridge.allowlist)
		.filter((entry) =>
			entry.tenants.some(
				(name) => findDeclaredTenant(tenants, name)?.id.toLowerCase() === tenantId.toLowerCase()
			)
		)
		.map(({ matrixUserId, email }) => ({ matrixUserId, email }));
}

function makeAssignedKey(tenantId: string, matrixUserId: string, address: string): string {
	return `${tenantId.toLowerCase()}|${matrixUserId}|${address.toLowerCase()}`;
}

// The accounts that setups saw assigned, in every tenant of the bridge: each is a person at an address,
// in a tenant.
export async function listAssignedPeople(
	database: DatabaseHandle,
	bridgeId: string
): Promise<ReadonlySet<string>> {
	const rows = await database.db
		.select({
			tenantId: tenantAccounts.tenantId,
			matrixUserId: tenantAccounts.matrixUserId,
			address: tenantAccounts.address
		})
		.from(tenantAccounts)
		.where(and(eq(tenantAccounts.bridgeId, bridgeId), isNotNull(tenantAccounts.assignedAt)));
	return new Set(
		rows.map(({ tenantId, matrixUserId, address }) =>
			makeAssignedKey(tenantId, matrixUserId, address)
		)
	);
}

// The people whom the allowlist names for the tenant and whose account no setup recorded assigned, at
// the address of their entry: a person added, or whose address changed.
export function listPeopleWaiting(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	assigned: ReadonlySet<string>
): PersonOfTenant[] {
	return listPeopleOfTenant(bridge, tenantId).filter(
		({ matrixUserId, email }) => !assigned.has(makeAssignedKey(tenantId, matrixUserId, email))
	);
}

// The same, once the accounts that setups saw assigned are read: what an update session applies.
export async function findPeopleWaiting(
	database: DatabaseHandle,
	bridge: { readonly id: string; readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string
): Promise<PersonOfTenant[]> {
	return listPeopleWaiting(bridge, tenantId, await listAssignedPeople(database, bridge.id));
}

// An account that a setup recorded for a person in a tenant: which it is, for whom and at which address,
// whether the setup made it, and whether it holds the assignment to the LINAGORA app now.
export interface RecordedAccount {
	readonly tenantId: string;
	readonly accountId: string;
	readonly matrixUserId: string;
	// In lowercase, as the table keeps it.
	readonly address: string;
	readonly isCreated: boolean;
	readonly isAssigned: boolean;
}

// The accounts that the setups of a bridge recorded, in every tenant of the bridge.
export async function listRecordedAccounts(
	database: DatabaseHandle,
	bridgeId: string
): Promise<RecordedAccount[]> {
	const rows = await database.db
		.select({
			tenantId: tenantAccounts.tenantId,
			accountId: tenantAccounts.accountId,
			matrixUserId: tenantAccounts.matrixUserId,
			address: tenantAccounts.address,
			isCreated: tenantAccounts.createdBySetup,
			assignedAt: tenantAccounts.assignedAt
		})
		.from(tenantAccounts)
		.where(eq(tenantAccounts.bridgeId, bridgeId));
	return rows.map(({ assignedAt, ...account }) => ({
		...account,
		isAssigned: assignedAt !== null
	}));
}

// The accounts of the tenant that the allowlist no longer asks for: no entry of the bridge names the address
// that the account was found or made for. The address decides, not the person: an address may pass from one
// Matrix account to another, whose entry names the same account, which the next session records for them.
// The person left the tenant, by an entry that no longer holds them or no longer names it, or their address
// changed, which leaves the account at the earlier address.
export function listAccountsLeft(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	accounts: readonly RecordedAccount[]
): RecordedAccount[] {
	const named = new Set(
		listPeopleOfTenant(bridge, tenantId).map(({ email }) => email.toLowerCase())
	);
	return accounts.filter(
		(account) =>
			account.tenantId.toLowerCase() === tenantId.toLowerCase() && !named.has(account.address)
	);
}

// The people whom an entry names for the tenant and whose account at the address of their entry is not
// recorded assigned yet, by their Matrix account. A person whose address changed is cut off from the bridge
// by the removal, or the deletion, of their earlier account while they have no other to open it, and the
// bridge hands a person with a link a sign-in URL that Microsoft would refuse: the earlier account stays
// until the one at the new address is assigned.
function findPeopleNotReady(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	accounts: readonly RecordedAccount[]
): ReadonlySet<string> {
	const assigned = new Set(
		accounts
			.filter(({ isAssigned }) => isAssigned)
			.map(({ tenantId: id, matrixUserId, address }) => makeAssignedKey(id, matrixUserId, address))
	);
	return new Set(
		listPeopleOfTenant(bridge, tenantId)
			.filter(
				({ matrixUserId, email }) => !assigned.has(makeAssignedKey(tenantId, matrixUserId, email))
			)
			.map(({ matrixUserId }) => matrixUserId)
	);
}

// The departures that a session may remove now: the accounts that left and hold the assignment, but not
// those of a person whom an entry still names at another address, whose account there is not assigned yet.
export function listDeparturesToRemove(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	accounts: readonly RecordedAccount[]
): RecordedAccount[] {
	const notReady = findPeopleNotReady(bridge, tenantId, accounts);
	return listAccountsLeft(bridge, tenantId, accounts).filter(
		({ isAssigned, matrixUserId }) => isAssigned && !notReady.has(matrixUserId)
	);
}

// The guest accounts that a setup made for people who left, which a tenant admin may have a session delete:
// the accounts that left and that a setup made, whatever their assignment, since one whose assignment a
// session removed stays in the tenant until then. A guest account that the tenant had before the setup, and
// an account of a member, are never offered, nor is that of a person whose account at a new address is not
// assigned yet.
export function listGuestsToOffer(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	accounts: readonly RecordedAccount[]
): RecordedAccount[] {
	const notReady = findPeopleNotReady(bridge, tenantId, accounts);
	return listAccountsLeft(bridge, tenantId, accounts).filter(
		({ isCreated, matrixUserId }) => isCreated && !notReady.has(matrixUserId)
	);
}

// The changes that wait for the tenant's next update session, given the accounts that its setups recorded:
// the people added, in the allowlist's order, then the people who left, in the order of their Matrix
// accounts, each once however many accounts of theirs the tenant holds assigned.
export function listChangesWaiting(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	accounts: readonly RecordedAccount[]
): WaitingChange[] {
	const assigned = new Set(
		accounts
			.filter(({ isAssigned }) => isAssigned)
			.map(({ tenantId: id, matrixUserId, address }) => makeAssignedKey(id, matrixUserId, address))
	);
	const added = listPeopleWaiting(bridge, tenantId, assigned).map(({ matrixUserId }) => ({
		kind: 'person added' as const,
		matrixUserId
	}));
	const left = [
		...new Set(
			listAccountsLeft(bridge, tenantId, accounts)
				.filter(({ isAssigned }) => isAssigned)
				.map(({ matrixUserId }) => matrixUserId)
		)
	]
		.sort()
		.map((matrixUserId) => ({ kind: 'person left' as const, matrixUserId }));
	return [...added, ...left];
}
