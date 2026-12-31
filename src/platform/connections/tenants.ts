import {
	emailDomain,
	listTenants,
	normalizeName,
	tenantSchema,
	type HeldTenants,
	type Tenant
} from '../../config.js';
import type { BridgeRow } from '../bridges/store.js';
import { hasHomeTenant, normalizeTenants } from '../bridges/tenants.js';
import { WAITING_FOR_HOME_TENANT, type ConnectionRole } from '../schema.js';

// What Graph says of a tenant to an account that signed in there with User.Read: "Only one object is
// returned in the collection" (List organizations, updated 2026-05-14, read 2026-12-20).
export interface TenantOrganization {
	readonly id: string;
	readonly displayName: string | null;
	readonly verifiedDomains: readonly string[];
}

// The most characters of a tenant's name that the platform keeps. Microsoft documents no maximum for
// the organization's display name, and 256 for a user's, which this follows (Graph, `organization`
// and `user` resource types, read 2026-12-31).
export const MOST_TENANT_NAME_CHARACTERS = 256;

// A tenant's name as one line of what shows. The tenant admin sets the display name, and the bridge
// writes it in its notices, a line for each tenant beside its sign-in URL: a name that breaks the
// line, or that holds characters which show nothing or reorder what is shown, would write lines of
// its own there. Whitespace and control characters, the line and paragraph separators included,
// become one space; the format characters (Unicode category Cf), among them the direction marks, the
// zero-width characters and the tag characters, are dropped, but the joiners that scripts and emoji
// need; and the name stops at the most characters, never inside one.
function cleanTenantName(displayName: string): string {
	const cleaned = displayName
		.toWellFormed()
		.replace(/(?![\u200C\u200D])\p{Cf}/gu, '')
		.replace(/[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]+/gu, ' ')
		.trim();
	return [...cleaned].slice(0, MOST_TENANT_NAME_CHARACTERS).join('').trim();
}

// The tenant an organization makes: its name is its display name, cleaned, and its email domains are
// its verified domains, in lowercase, which a chat request matches a Teams colleague's address
// against. A domain the bridge would not take as one is left out; null for an organization the bridge
// would refuse, one without a name, an id of the right form, or a domain left.
export function makeTenantOf(organization: TenantOrganization): Tenant | null {
	const domains = organization.verifiedDomains
		.map((domain) => domain.trim().toLowerCase())
		.filter((domain) => emailDomain.safeParse(domain).success);
	const made = tenantSchema.safeParse({
		id: organization.id,
		name: cleanTenantName(organization.displayName ?? ''),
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

// What the bridge does once a tenant is saved, which the tenant admin hears at once, since it goes on
// after: it starts, for the home tenant of a bridge that waits and registers, which takes the control
// plane's update, minutes; it restarts with the tenant, for a running bridge, which takes seconds; or
// it keeps waiting for its home tenant, for a partner tenant of a bridge that waits.
export type BridgeProgress = 'starting' | 'restarting' | 'waiting';

export function describeBridgeProgress(saved: BridgeRow): BridgeProgress {
	if (saved.state !== WAITING_FOR_HOME_TENANT) return 'restarting';
	return hasHomeTenant(saved.tenants) ? 'starting' : 'waiting';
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
