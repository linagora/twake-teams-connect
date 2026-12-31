import {
	allowlistSchema,
	findDeclaredTenant,
	type HeldTenants,
	type Tenant
} from '../../config.js';
import { findOtherAddress } from '../../modules/link/addresses.js';
import { fetchLinkSummaries, type LinkSummary } from '../../modules/link/summaries.js';
import type { BridgeRunnerDeps } from './creation.js';
import { withBridgeDatabase } from './databases.js';
import type { BridgeRow } from './store.js';
import { normalizeTenants } from './tenants.js';

// The words of the admin API for a link: the bridge itself calls `active` what is made here, and
// holds no row for what is not made. A link made says the address of its account when it is not the
// entry's any longer, and null otherwise: the link goes on through that account. A broken link says
// none, since it takes the account of the entry's address when its user signs in again.
export type AllowlistLinkState =
	| { readonly state: 'made'; readonly otherAddress: string | null }
	| { readonly state: 'broken'; readonly brokenAt: string }
	| { readonly state: 'not made' };

export interface AllowlistTenantLink {
	readonly id: string;
	readonly name: string;
	readonly link: AllowlistLinkState;
}

// An entry of the allowlist as the platform keeps it, but with its tenants by id and by the name
// the bridge declares them under, not as the entry spells them, each with the state of its link.
export interface AllowlistEntryLinks {
	readonly matrixUserId: string;
	readonly email: string;
	readonly tenants: readonly AllowlistTenantLink[];
}

// Each entry of the bridge's allowlist, as the platform keeps it, with the state of the internal
// user's link in each tenant the entry names. The platform reads the links as the bridge's role,
// from the bridge's database, through the bridge's own query, as its copy of link periods does:
// whether the bridge's process runs or not.
export async function fetchAllowlistLinks(
	deps: Pick<BridgeRunnerDeps, 'config' | 'secretBox'>,
	bridge: BridgeRow
): Promise<AllowlistEntryLinks[]> {
	const allowlist = allowlistSchema.parse(bridge.allowlist);
	// Without entries, nothing to read: a bridge still `creating` may have no table yet, and a
	// deleted one has no database any longer.
	if (allowlist.length === 0) return [];
	const tenants = normalizeTenants(bridge.tenants);
	const summaries = await withBridgeDatabase(deps, bridge, fetchLinkSummaries);
	const summaryOf = new Map(
		summaries.map((summary) => [makeLinkKey(summary.matrixUserId, summary.tenantId), summary])
	);
	return allowlist.map((entry) => ({
		matrixUserId: entry.matrixUserId,
		email: entry.email,
		tenants: listNamedTenants(tenants, entry.tenants).map((tenant) => ({
			id: tenant.id,
			name: tenant.name,
			link: computeLinkState(
				summaryOf.get(makeLinkKey(entry.matrixUserId, tenant.id)) ?? null,
				entry.email
			)
		}))
	}));
}

// The tenants an entry names, each once, in the entry's order: a name written twice, or under
// another case, is the same tenant, as the bridge reads it.
function listNamedTenants(tenants: HeldTenants, names: readonly string[]): Tenant[] {
	const named = names.map((name) => {
		const tenant = findDeclaredTenant(tenants, name);
		// The platform saves no entry that names a tenant the bridge does not declare, which the
		// bridge would refuse to start with.
		if (tenant === null)
			throw new Error('The allowlist names a tenant the bridge does not declare');
		return tenant;
	});
	return [...new Map(named.map((tenant) => [tenant.id, tenant])).values()];
}

function computeLinkState(summary: LinkSummary | null, entryEmail: string): AllowlistLinkState {
	if (summary === null) return { state: 'not made' };
	if (summary.brokenAt === null) {
		return { state: 'made', otherAddress: findOtherAddress(summary.accountEmail, entryEmail) };
	}
	return { state: 'broken', brokenAt: summary.brokenAt.toISOString() };
}

// A tenant's id is a UUID, so that the pair reads one way only.
function makeLinkKey(matrixUserId: string, tenantId: string): string {
	return `${tenantId}/${matrixUserId}`;
}
