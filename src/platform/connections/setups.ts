import { and, eq } from 'drizzle-orm';

import type { Tenant } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { tenantSetups, type SetupStep, type TenantSetupState } from '../schema.js';

// How a tenant was set up, in the words the APIs give: by a session of the platform, `done` or
// `incomplete`, or by hand, which is every tenant that no session set up.
export type TenantSetupWord = TenantSetupState | 'byHand';

export interface TenantSetup {
	readonly state: TenantSetupState;
	// The step that failed, where one did: an `incomplete` setup that none failed was cut short.
	readonly failedStep: SetupStep | null;
}

export async function saveTenantSetup(
	database: DatabaseHandle,
	tenant: { readonly bridgeId: string; readonly tenantId: string },
	setup: TenantSetup
): Promise<void> {
	await database.db
		.insert(tenantSetups)
		.values({ ...tenant, ...setup })
		.onConflictDoUpdate({
			target: [tenantSetups.bridgeId, tenantSetups.tenantId],
			set: { ...setup, updatedAt: new Date() }
		});
}

// A tenant connected by hand has none: a record of an earlier connection of the same tenant would
// say a session set it up.
export async function deleteTenantSetup(
	database: DatabaseHandle,
	tenant: { readonly bridgeId: string; readonly tenantId: string }
): Promise<void> {
	await database.db
		.delete(tenantSetups)
		.where(
			and(eq(tenantSetups.bridgeId, tenant.bridgeId), eq(tenantSetups.tenantId, tenant.tenantId))
		);
}

// The setups of a bridge's tenants, by the tenant's id in lowercase.
export async function readTenantSetups(
	database: DatabaseHandle,
	bridgeId: string
): Promise<ReadonlyMap<string, TenantSetup>> {
	const rows = await database.db
		.select()
		.from(tenantSetups)
		.where(eq(tenantSetups.bridgeId, bridgeId));
	return new Map(
		rows.map(({ tenantId, state, failedStep }) => [tenantId.toLowerCase(), { state, failedStep }])
	);
}

export function describeSetup(setup: TenantSetup | undefined): TenantSetupWord {
	return setup === undefined ? 'byHand' : setup.state;
}

export interface SetUpTenant extends Tenant {
	readonly setup: TenantSetupWord;
}

export interface SetUpTenants {
	readonly home?: SetUpTenant;
	readonly partners: readonly SetUpTenant[];
}

export async function describeSetUpTenants(
	database: DatabaseHandle,
	bridge: { readonly id: string; readonly tenants: unknown }
): Promise<SetUpTenants> {
	const setups = await readTenantSetups(database, bridge.id);
	const setUp = (tenant: Tenant): SetUpTenant => ({
		...tenant,
		setup: describeSetup(setups.get(tenant.id.toLowerCase()))
	});
	const { home, partners } = normalizeTenants(bridge.tenants);
	return {
		...(home === undefined || home === null ? {} : { home: setUp(home) }),
		partners: partners.map(setUp)
	};
}

// The tenants as a bridge's row holds them, each with how it was set up, for the admin API, which
// tells a row as it is: a key that the row does not hold stays out, a deleted bridge's among them.
export async function describeHeldTenants(
	database: DatabaseHandle,
	bridge: { readonly id: string; readonly tenants: unknown }
): Promise<Readonly<Record<string, unknown>>> {
	const held: Record<string, unknown> =
		typeof bridge.tenants === 'object' && bridge.tenants !== null ? { ...bridge.tenants } : {};
	const { home, partners } = await describeSetUpTenants(database, bridge);
	if (home !== undefined) held.home = home;
	if ('partners' in held) held.partners = partners;
	return held;
}
