import { listTenants, type Tenant } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { BridgeRow } from '../bridges/store.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { recordChange, type TraceDeps } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import {
	findPeopleWaiting,
	listAccountsLeft,
	listRecordedAccounts,
	type PersonOfTenant,
	type RecordedAccount
} from './changes.js';
import { listUpdateScopes, type OnboardingScope } from './setup-microsoft.js';
import { findSetupRecord } from './setups.js';
import type { ConnectionRow } from './store.js';

// What the session of an update URL does, as the bridge and the setups are now: the tenant it is for, the
// people waiting in it, and the permissions that it asks for, which are the ones that its changes need
// and no more.
export interface UpdatePlan {
	readonly tenant: Tenant;
	// The people whom the allowlist names for the tenant and whose account no setup recorded assigned.
	readonly people: readonly PersonOfTenant[];
	// The accounts that left and still hold the assignment: no entry of the allowlist names their address
	// for the tenant any more. The session removes their assignments, as it finds them after the people
	// waiting are assigned, which is not this list's, read before.
	readonly departures: readonly RecordedAccount[];
	// Whether the tenant still lacks the grant of the LINAGORA app's permissions: a session that left that
	// step, or that no record tells the steps of, did not make it. The tenant admin's session then asks for
	// the permission to grant, which a tenant whose grant stands is not asked for.
	readonly needsGrant: boolean;
	readonly scopes: readonly OnboardingScope[];
}

export type UpdateRead =
	| { readonly kind: 'plan'; readonly plan: UpdatePlan }
	// The tenant is not the bridge's any more, or no session set it up any more, which a connection
	// by hand clears: nothing says what its session would apply.
	| { readonly kind: 'not connected' };

// The use of an update URL, recorded once its session starts, under the author of its ask, with the tenant
// it was for and the URL it consumed. The session's own end is the `tenant.setup` record that follows.
export async function recordUpdateUse(
	deps: TraceDeps,
	bridge: BridgeRow,
	connection: ConnectionRow,
	tenantId: string
): Promise<void> {
	await recordChange(deps, readAuthor(connection), {
		action: 'connection.use',
		organizationId: bridge.organizationId,
		targets: [
			{ kind: 'bridge', id: bridge.id, change: null },
			{ kind: 'tenant', id: tenantId, change: null },
			{ kind: 'connection', id: connection.id, change: 'removed' }
		],
		outcome: 'done'
	});
}

// Reads what an update URL's session would do for its tenant.
export async function readUpdate(
	database: DatabaseHandle,
	bridge: BridgeRow,
	connection: Pick<ConnectionRow, 'forTenantId' | 'role'>
): Promise<UpdateRead> {
	const tenantId = connection.forTenantId;
	if (tenantId === null) return { kind: 'not connected' };
	const tenant = listTenants(normalizeTenants(bridge.tenants)).find(
		({ id }) => id.toLowerCase() === tenantId.toLowerCase()
	);
	if (tenant === undefined) return { kind: 'not connected' };
	const record = await findSetupRecord(database, { bridgeId: bridge.id, tenantId });
	if (record === null) return { kind: 'not connected' };
	const people = await findPeopleWaiting(database, bridge, tenantId);
	const departures = listAccountsLeft(
		bridge,
		tenantId,
		await listRecordedAccounts(database, bridge.id)
	).filter(({ isAssigned }) => isAssigned);
	const needsGrant = record.state !== 'done' && record.done?.includes('grant') !== true;
	return {
		kind: 'plan',
		plan: {
			tenant,
			people,
			departures,
			needsGrant,
			scopes: listUpdateScopes({
				role: connection.role,
				needsGrant,
				hasPeopleWaiting: people.length > 0,
				deletesGuests: false
			})
		}
	};
}
