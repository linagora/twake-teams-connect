import { allowlistSchema, type Tenant } from '../../config.js';
import { fetchAllowlistLinks, type AllowlistEntryLinks } from '../bridges/allowlist-links.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { computeBridgeState, type BridgeViewState } from '../bridges/states.js';
import { findOrganizationBridge, listBridges, type BridgeRow } from '../bridges/store.js';
import { summarizeBridge } from '../bridges/summary.js';
import { normalizeTenants } from '../bridges/tenants.js';
import type { ChangeIssue } from '../bridges/tenants-and-allowlist.js';
import type { OrganizationPatterns } from '../config.js';
import type { ControlPlaneApi } from '../organizations/control-plane.js';
import { parseTraceQuery } from '../trace/query.js';
import { fetchTracePage, type TracePage } from '../trace/store.js';
import { readDeployments } from './deployments.js';
import { joinOrganizations, type ConsoleOrganization } from './organizations.js';
import { readOrganizationTenants, type OrganizationTenantsRead } from './tenants.js';

// A read that depends on a system outside the platform says so in its result, which a route answers.
export type OrganizationsRead =
	| { readonly kind: 'listed'; readonly organizations: readonly ConsoleOrganization[] }
	| { readonly kind: 'control plane unavailable' };

// What an organization's own admin is told of its bridge: where it stands, and the tenants it holds.
export interface OrganizationBridgeRead {
	readonly serverName: string;
	readonly state: BridgeViewState;
	readonly home: Tenant | null;
	readonly partners: readonly Tenant[];
	// The Matrix accounts of the bridge's allowlist, which its row holds, in lowercase.
	readonly allowlistedUserIds: ReadonlySet<string>;
}

// An organization's allowlist as its bridge keeps it, with the state of each person's link in each
// tenant their entry names: the bridge's own, as the admin API tells it (`GET /bridges/{id}/allowlist`).
export interface AllowlistRead extends OrganizationBridgeRead {
	readonly entries: readonly AllowlistEntryLinks[];
}

// A page of the trace, or why the query asking for it is refused.
export type TraceRead =
	| { readonly kind: 'page'; readonly page: TracePage }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] };

// What a console route reads of the platform, and nothing it could change: with `ConsoleChanges`,
// the only doors a route has to the platform's own modules (console/README.md).
export interface ConsoleReads {
	// The organizations the chat control plane deploys, joined with the platform's bridges.
	listOrganizations(): Promise<OrganizationsRead>;
	// The bridge of an organization that has one that is not deleted, else null.
	readOrganizationBridge(organizationId: string): Promise<OrganizationBridgeRead | null>;
	// The allowlist of the organization's bridge, read from the bridge's own database whether its
	// process runs or not, or null for an organization without a bridge.
	readAllowlist(organizationId: string): Promise<AllowlistRead | null>;
	// The trace of the platform's changes, newest first. `query` is the request's, as it came, which
	// the read checks.
	readTrace(query: unknown): Promise<TraceRead>;
	// What the Tenants section shows of the organization: its bridge's state, its tenants and the
	// connection URLs not used yet.
	readOrganizationTenants(organizationId: string): Promise<OrganizationTenantsRead>;
}

export interface ConsoleReadsDeps {
	readonly bridges: BridgeRunnerDeps;
	readonly controlPlane: ControlPlaneApi;
	readonly patterns: OrganizationPatterns;
}

export function makeConsoleReads(deps: ConsoleReadsDeps): ConsoleReads {
	const describeBridge = (row: BridgeRow): OrganizationBridgeRead => {
		const { home, partners } = normalizeTenants(row.tenants);
		return {
			serverName: row.serverName,
			state: computeBridgeState(row.state, deps.bridges.processes.getStatus(row.id)),
			home: home ?? null,
			partners,
			allowlistedUserIds: new Set(
				allowlistSchema.parse(row.allowlist).map(({ matrixUserId }) => matrixUserId.toLowerCase())
			)
		};
	};
	return {
		listOrganizations: async () => {
			const deployments = await readDeployments(deps.controlPlane, deps.bridges.logger);
			if (deployments === null) return { kind: 'control plane unavailable' };
			const rows = (await listBridges(deps.bridges.database)).filter(
				({ state }) => state !== 'deleted'
			);
			const bridges = await Promise.all(
				rows.map((row) => summarizeBridge(deps.bridges.processes, row))
			);
			return {
				kind: 'listed',
				organizations: joinOrganizations(deps.patterns, deployments, bridges)
			};
		},
		readOrganizationBridge: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			return row === null ? null : describeBridge(row);
		},
		readAllowlist: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			if (row === null) return null;
			return { ...describeBridge(row), entries: await fetchAllowlistLinks(deps.bridges, row) };
		},
		readTrace: async (query) => {
			const parsed = parseTraceQuery(query);
			if (parsed.kind === 'invalid') return parsed;
			return { kind: 'page', page: await fetchTracePage(deps.bridges.database, parsed.query) };
		},
		readOrganizationTenants: (organizationId) =>
			readOrganizationTenants(deps.bridges, organizationId)
	};
}
