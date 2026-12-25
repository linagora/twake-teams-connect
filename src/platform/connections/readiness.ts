import { listTenants } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { listAssignedPeople, listPeopleWaiting } from './changes.js';
import { readTenantSetups } from './setups.js';

// The tenants being prepared for each person of a bridge, by their Matrix account: the names of the
// tenants where the bridge bot cannot give them a sign-in URL yet, since Microsoft would refuse it
// (#386). The bridge reads it as the `preparing` key of its allowlist's entries, at each start.
export type PreparingTenants = ReadonlyMap<string, readonly string[]>;

// The bridge, as the rule reads it: the tenants it declares and the allowlist that names them.
interface ReadiedBridge {
	readonly id: string;
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

// Who is ready where, in the one place that says it. A tenant that a session set up, `done` or
// `incomplete`, prepares its people: a person is ready there when `platform.tenant_accounts` records an
// account assigned at the address of their entry, and is being prepared until then, whoever they are,
// including a person added or whose address changed since the session. A tenant that no session set up
// was set up by hand, by the script or the Entra admin center, which the platform does not follow: its
// people are ready at once.
export function computePreparingTenants(
	bridge: Pick<ReadiedBridge, 'tenants' | 'allowlist'>,
	setUpTenantIds: ReadonlySet<string>,
	assigned: ReadonlySet<string>
): PreparingTenants {
	const preparing = new Map<string, string[]>();
	for (const tenant of listTenants(normalizeTenants(bridge.tenants))) {
		if (!setUpTenantIds.has(tenant.id.toLowerCase())) continue;
		for (const { matrixUserId } of listPeopleWaiting(bridge, tenant.id, assigned)) {
			preparing.set(matrixUserId, [...(preparing.get(matrixUserId) ?? []), tenant.name]);
		}
	}
	return preparing;
}

// The same, once the bridge's setups and the accounts they saw assigned are read. Where the platform
// names no onboarding app, it runs no session, so that every tenant is set up by hand, whatever an
// earlier session recorded, as `askConnection` has it of the update URLs: nobody would be made ready.
export async function fetchPreparingTenants(
	database: DatabaseHandle,
	bridge: ReadiedBridge,
	canRunSessions: boolean
): Promise<PreparingTenants> {
	if (!canRunSessions) return new Map();
	const setups = await readTenantSetups(database, bridge.id);
	return computePreparingTenants(
		bridge,
		new Set(setups.keys()),
		await listAssignedPeople(database, bridge.id)
	);
}

// What each bridge's process was told at its last start, which the platform keeps in its memory: it
// starts the process of each bridge that runs, when it starts and at each change, so that it knows
// what the process holds without asking it. A session that ends compares it with the readiness then.
export interface ToldTenants {
	remember(bridgeId: string, preparing: PreparingTenants): void;
	// Null for a bridge whose process this platform did not start.
	find(bridgeId: string): PreparingTenants | null;
}

export function makeToldTenants(): ToldTenants {
	const told = new Map<string, PreparingTenants>();
	return {
		remember: (bridgeId, preparing) => {
			told.set(bridgeId, preparing);
		},
		find: (bridgeId) => told.get(bridgeId) ?? null
	};
}

// Whether a person whom the bridge was told to wait for a tenant is not waiting for it now: a session
// made their account ready, which asks the bridge to start again, so that its bot writes to them. A
// person whom the allowlist no longer names there counts too, which a change of the allowlist has the
// bridge start again for, so that its process is told then, before any session ends.
export function hasSomeoneBecomeReady(told: PreparingTenants, now: PreparingTenants): boolean {
	return [...told].some(([matrixUserId, names]) =>
		names.some((name) => now.get(matrixUserId)?.includes(name) !== true)
	);
}
