import {
	emailDomain,
	listTenants,
	normalizeName,
	tenantSchema,
	type HeldTenants,
	type Tenant
} from '../../config.js';
import { hasHomeTenant, normalizeTenants } from '../bridges/tenants.js';
import type { ConnectionRole } from '../schema.js';

// What Graph says of a tenant to an account that signed in there with User.Read: "Only one object is
// returned in the collection" (List organizations, updated 2026-05-14, read 2026-12-20).
export interface TenantOrganization {
	readonly id: string;
	readonly displayName: string | null;
	readonly verifiedDomains: readonly string[];
}

// The tenant an organization makes: its name is its display name, and its email domains are its
// verified domains, in lowercase, which a chat request matches a Teams colleague's address against.
// A domain the bridge would not take as one is left out; null for an organization the bridge would
// refuse, one without a name, an id of the right form, or a domain left.
export function makeTenantOf(organization: TenantOrganization): Tenant | null {
	const domains = organization.verifiedDomains
		.map((domain) => domain.trim().toLowerCase())
		.filter((domain) => emailDomain.safeParse(domain).success);
	const made = tenantSchema.safeParse({
		id: organization.id,
		name: organization.displayName ?? '',
		emailDomains: [...new Set(domains)]
	});
	return made.success ? made.data : null;
}

// Why a tenant joins none of the bridge's tenants: the bridge knows it already, or another of its
// tenants has its name, which the bridge's allowlist names them by.
export type TenantConflict = 'already connected' | 'name taken';

// Reads the tenants as the bridge's row keeps them: those of a bridge that waits for its home
// tenant have no home tenant.
export function findTenantConflict(tenants: unknown, tenant: Tenant): TenantConflict | null {
	const known = listTenants(normalizeTenants(tenants));
	if (known.some((other) => other.id === tenant.id)) return 'already connected';
	if (known.some((other) => normalizeName(other.name) === normalizeName(tenant.name))) {
		return 'name taken';
	}
	return null;
}

export type ConnectedTenants =
	| { readonly kind: 'connected'; readonly tenants: HeldTenants }
	| { readonly kind: 'home tenant exists' };

// The tenants once the tenant connects in its role: a partner tenant joins the partner tenants,
// and a home tenant becomes the bridge's, which a bridge that waits for one takes and a bridge
// that has one refuses.
export function computeConnectedTenants(
	tenants: HeldTenants,
	role: ConnectionRole,
	tenant: Tenant
): ConnectedTenants {
	if (role === 'partner') {
		return { kind: 'connected', tenants: { ...tenants, partners: [...tenants.partners, tenant] } };
	}
	return hasHomeTenant(tenants)
		? { kind: 'home tenant exists' }
		: { kind: 'connected', tenants: { home: tenant, partners: tenants.partners } };
}
