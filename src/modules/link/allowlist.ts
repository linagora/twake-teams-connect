import {
	listTenants,
	normalizeName,
	type AllowlistEntry,
	type Tenant,
	type Tenants
} from '../../config.js';

// An internal user the allowlist names, with the tenants where they have a Teams account, and, among
// them, those still being prepared for them: the account there is not ready, so that a sign-in URL
// would be refused (#386). A tenant the person has a link in is never being prepared.
export interface AllowedUser {
	readonly matrixUserId: string;
	readonly email: string;
	readonly tenants: readonly Tenant[];
	readonly preparingTenantIds: ReadonlySet<string>;
}

export interface Allowlist {
	findUser(matrixUserId: string): AllowedUser | null;
	findTenant(tenantId: string): Tenant | null;
	// Every internal user the allowlist names, in the order of its entries.
	listUsers(): readonly AllowedUser[];
}

export function makeAllowlist(tenants: Tenants, entries: readonly AllowlistEntry[]): Allowlist {
	const declared = new Map(listTenants(tenants).map((tenant) => [tenant.id, tenant]));
	const users = new Map(
		entries.map((entry) => [
			entry.matrixUserId,
			{
				matrixUserId: entry.matrixUserId,
				email: entry.email,
				tenants: entry.tenantIds
					.map((id) => declared.get(id))
					.filter((tenant) => tenant !== undefined),
				preparingTenantIds: new Set(entry.preparingTenantIds)
			}
		])
	);
	return {
		findUser: (matrixUserId) => users.get(matrixUserId) ?? null,
		findTenant: (tenantId) => declared.get(tenantId) ?? null,
		listUsers: () => [...users.values()]
	};
}

// The tenant of the user's entry that a command names, as people type it.
export function findTenantByName(user: AllowedUser, name: string): Tenant | null {
	return user.tenants.find((tenant) => normalizeName(tenant.name) === normalizeName(name)) ?? null;
}

// The tenant of the user's entry with that id, if the entry still names it.
export function findTenantById(user: AllowedUser, tenantId: string): Tenant | null {
	return user.tenants.find((tenant) => tenant.id === tenantId) ?? null;
}

// Whether the tenant is being prepared for the user: the allowlist says so, and they have no link
// there, broken or not, which they signed in to once.
export function isBeingPrepared(
	user: AllowedUser,
	tenantId: string,
	linkedTenantIds: ReadonlySet<string>
): boolean {
	return user.preparingTenantIds.has(tenantId) && !linkedTenantIds.has(tenantId);
}

// The tenants of the user's entry that are being prepared for them, given the tenants of their links.
export function listPreparingTenants(
	user: AllowedUser,
	linkedTenantIds: ReadonlySet<string>
): readonly Tenant[] {
	return user.tenants.filter(({ id }) => isBeingPrepared(user, id, linkedTenantIds));
}

// The user and the tenant of a link the allowlist allows, null when the allowlist no longer names
// the user, or their entry no longer names the tenant.
export function findAllowedTenant(
	allowlist: Allowlist,
	matrixUserId: string,
	tenantId: string
): { readonly user: AllowedUser; readonly tenant: Tenant } | null {
	const user = allowlist.findUser(matrixUserId);
	const tenant = user === null ? null : findTenantById(user, tenantId);
	return user === null || tenant === null ? null : { user, tenant };
}

// Whether two email addresses are the same one: they compare in lowercase.
export function isSameAddress(one: string, other: string): boolean {
	return one.toLowerCase() === other.toLowerCase();
}

// Whether the address belongs to one of the tenant's email domains, which compare in lowercase.
export function hasEmailDomain(tenant: Tenant, email: string): boolean {
	const domain = email.slice(email.lastIndexOf('@') + 1).toLowerCase();
	return tenant.emailDomains.some((tenantDomain) => tenantDomain.toLowerCase() === domain);
}
