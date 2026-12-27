import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { computeBridgeState, type BridgeViewState } from '../bridges/states.js';
import { findOrganizationBridge } from '../bridges/store.js';
import { fetchPendingConnections } from '../connections/pending.js';
import { describeSetUpTenants, type SetUpTenant } from '../connections/setups.js';
import type { ConnectionRow } from '../connections/store.js';
import type { ConnectionFailure, ConnectionRole, ExpectedPerson } from '../schema.js';

// What the Tenants section tells of a connection URL its tenant admin could still use: never the
// URL itself, whose token the platform keeps no copy of.
export interface PendingConnection {
	readonly id: string;
	readonly role: ConnectionRole;
	// The tenant that an update URL is for, null for a connection URL.
	readonly tenantId: string | null;
	// The people chosen with a connection URL, as the allowlist has them now, none for an update URL.
	readonly people: readonly ExpectedPerson[];
	readonly createdAt: string;
	readonly expiresAt: string;
	// Why the last attempt through the URL failed, by the words the pages of a connection use, and
	// when: the console words each in its own languages.
	readonly failure: { readonly reason: ConnectionFailure; readonly at: string } | null;
}

// What the Tenants section reads of an organization: where its bridge stands, the tenants it holds
// and the connection URLs not used yet.
export interface OrganizationTenantsRead {
	// Null for an organization without a bridge, or whose bridge is deleted.
	readonly bridge: {
		readonly state: BridgeViewState;
		// The step of the bridge's creation, or of a change of its tenants, that failed last.
		readonly failedStep: string | null;
	} | null;
	readonly home: SetUpTenant | null;
	readonly partners: readonly SetUpTenant[];
	readonly connections: readonly PendingConnection[];
	// The LINAGORA app's id, which a partner tenant's script takes as its `-AppId`.
	readonly appId: string;
}

export function toPendingConnection(connection: ConnectionRow): PendingConnection {
	return {
		id: connection.id,
		role: connection.role,
		tenantId: connection.forTenantId,
		people: connection.people,
		createdAt: connection.createdAt.toISOString(),
		expiresAt: connection.expiresAt.toISOString(),
		failure:
			connection.failure === null || connection.failedAt === null
				? null
				: { reason: connection.failure, at: connection.failedAt.toISOString() }
	};
}

export async function readOrganizationTenants(
	deps: BridgeRunnerDeps,
	organizationId: string
): Promise<OrganizationTenantsRead> {
	const appId = deps.config.microsoft.client.clientId;
	const row = await findOrganizationBridge(deps.database, organizationId);
	if (row === null) return { bridge: null, home: null, partners: [], connections: [], appId };
	const pending = await fetchPendingConnections(deps, row.id);
	const { home, partners } = await describeSetUpTenants(deps.database, row);
	return {
		bridge: {
			state: computeBridgeState(row.state, deps.processes.getStatus(row.id)),
			failedStep: row.failedStep
		},
		home: home ?? null,
		partners,
		connections: pending.kind === 'listed' ? pending.connections.map(toPendingConnection) : [],
		appId
	};
}
