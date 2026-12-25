import { and, eq, isNotNull } from 'drizzle-orm';

import { allowlistSchema, findDeclaredTenant } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { tenantAccounts } from '../schema.js';

// A change that a tenant set up by a session has waiting, which an update session applies: a person
// whom the allowlist names for the tenant, or whose address changed since, and whose account the setup
// has not recorded assigned. The changes waiting are what the allowlist asks for, less what the setup
// recorded as done. Nothing is ever removed or unassigned here: a person who left, or an earlier address,
// is the departures' business.
export interface WaitingChange {
	readonly kind: 'person added';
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

export function listChangesWaiting(
	bridge: { readonly tenants: unknown; readonly allowlist: unknown },
	tenantId: string,
	assigned: ReadonlySet<string>
): WaitingChange[] {
	return listPeopleWaiting(bridge, tenantId, assigned).map(({ matrixUserId }) => ({
		kind: 'person added',
		matrixUserId
	}));
}
