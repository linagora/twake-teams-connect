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
import {
	joinOrganizations,
	toConsoleBridge,
	type ConsoleBridgeWithTenants,
	type ConsoleOrganization,
	type ConsoleOrganizationDetails,
	type ConsoleOrganizationWithTenants
} from './organizations.js';
import { readOrganizationTenants, type OrganizationTenantsRead } from './tenants.js';

// A read that depends on a system outside the platform says so in its result, which a route answers.
export type OrganizationsRead<Organization = ConsoleOrganization> =
	| { readonly kind: 'listed'; readonly organizations: readonly Organization[] }
	| { readonly kind: 'control plane unavailable' };

// One organization as the Twake dashboard reads it, or that the platform knows nothing of it: it is
// neither deployed nor has a bridge. The bridge of an organization is told whether the control plane
// answers or not, and an organization without one is not told then.
export type OrganizationDetailsRead =
	| { readonly kind: 'read'; readonly organization: ConsoleOrganizationDetails }
	| { readonly kind: 'not found' }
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
	// The same, for the Twake dashboard: each bridge with its tenants, and no proposal.
	listOrganizationsWithTenants(): Promise<OrganizationsRead<ConsoleOrganizationWithTenants>>;
	// One organization, for the Twake dashboard: the control plane's deployment of it, its bridge with
	// its tenants, and the values a creation is proposed with.
	readOrganizationDetails(organizationId: string): Promise<OrganizationDetailsRead>;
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
	const describeTenants = (row: BridgeRow): ConsoleBridgeWithTenants['tenants'] => {
		const { home, partners } = normalizeTenants(row.tenants);
		return { home: home ?? null, partners };
	};
	// The organizations the control plane deploys joined with the platform's bridges that are not
	// deleted, and the rows of those bridges, or null while the control plane does not answer.
	const readJoined = async () => {
		const deployments = await readDeployments(deps.controlPlane, deps.bridges.logger);
		if (deployments === null) return null;
		const rows = (await listBridges(deps.bridges.database)).filter(
			({ state }) => state !== 'deleted'
		);
		const bridges = await Promise.all(
			rows.map((row) => summarizeBridge(deps.bridges.processes, row))
		);
		return { rows, organizations: joinOrganizations(deps.patterns, deployments, bridges) };
	};
	return {
		listOrganizations: async () => {
			const joined = await readJoined();
			if (joined === null) return { kind: 'control plane unavailable' };
			return { kind: 'listed', organizations: joined.organizations };
		},
		listOrganizationsWithTenants: async () => {
			const joined = await readJoined();
			if (joined === null) return { kind: 'control plane unavailable' };
			const tenantsOf = new Map(joined.rows.map((row) => [row.id, describeTenants(row)]));
			return {
				kind: 'listed',
				organizations: joined.organizations.map(
					({ id, domain, deployment, bridge }): ConsoleOrganizationWithTenants => {
						const tenants = bridge === null ? undefined : tenantsOf.get(bridge.id);
						if (bridge !== null && tenants === undefined) {
							throw new Error('A bridge of the list has no row');
						}
						return {
							id,
							domain,
							deployment,
							bridge: bridge === null || tenants === undefined ? null : { ...bridge, tenants }
						};
					}
				)
			};
		},
		readOrganizationDetails: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			const bridge = row === null ? null : await summarizeBridge(deps.bridges.processes, row);
			const withTenants =
				row === null || bridge === null
					? null
					: { ...toConsoleBridge(bridge), tenants: describeTenants(row) };
			const deployments = await readDeployments(deps.controlPlane, deps.bridges.logger);
			// What the control plane says is left out when it does not answer: the bridge is all that is
			// told, and an organization with none cannot be told to exist.
			if (deployments === null) {
				if (withTenants === null) return { kind: 'control plane unavailable' };
				return {
					kind: 'read',
					organization: {
						id: organizationId,
						domain: null,
						deployment: null,
						bridge: withTenants,
						proposal: null,
						controlPlane: 'unavailable'
					}
				};
			}
			const deployment = deployments.find(({ organization }) => organization === organizationId);
			if (deployment === undefined && bridge === null) return { kind: 'not found' };
			const [joined] = joinOrganizations(
				deps.patterns,
				deployment === undefined ? [] : [deployment],
				bridge === null ? [] : [bridge]
			);
			if (joined === undefined) throw new Error('The organization was not joined');
			return {
				kind: 'read',
				organization: {
					id: joined.id,
					domain: joined.domain,
					deployment: joined.deployment,
					bridge: withTenants,
					proposal: joined.proposal,
					controlPlane: 'available'
				}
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
