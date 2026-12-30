import { allowlistSchema } from '../../config.js';
import { computeCredentialState, type CredentialState } from '../../infra/credential-ends.js';
import { findAgreement } from '../agreement/store.js';
import { describeAgreement, type AgreementView } from '../agreement/view.js';
import { fetchAllowlistLinks, type AllowlistEntryLinks } from '../bridges/allowlist-links.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { computeBridgeState, type BridgeViewState } from '../bridges/states.js';
import { findOrganizationBridge, listBridges, type BridgeRow } from '../bridges/store.js';
import { summarizeBridge, type BridgeSummary } from '../bridges/summary.js';
import type { ChangeIssue } from '../bridges/tenants-and-allowlist.js';
import type { OrganizationPatterns } from '../config.js';
import type { SetUpTenant } from '../connections/setups.js';
import { listCredentialEnds, type PlatformCredential } from '../credentials.js';
import type { ControlPlaneApi } from '../organizations/control-plane.js';
import { makeAdminTracePage, type AdminTracePage } from '../trace/admin-page.js';
import { parseTraceQuery } from '../trace/query.js';
import { fetchTracePage } from '../trace/store.js';
import { readDeployments } from './deployments.js';
import { makeStatementReads, type StatementReads } from './statement-reads.js';
import {
	describeTenants,
	joinOrganizations,
	summarizeBridgeWithTenants,
	toConsoleBridge,
	toConsoleBridgeWithTenants,
	toJoinedOrganization,
	type BridgeWithTenants,
	type ConsoleBridge,
	type ConsoleOrganization,
	type ConsoleOrganizationDetails,
	type ConsoleOrganizationWithTenants,
	type JoinedOrganization
} from './organizations.js';
import {
	makeOrganizationTraceReads,
	type OrganizationTracePeopleRead,
	type OrganizationTraceRead
} from './organization-trace-reads.js';
import { readOrganizationTenants, type OrganizationTenantsRead } from './tenants.js';
import {
	makeTraceReads,
	type DashboardTracePeopleRead,
	type DashboardTraceRead
} from './trace-reads.js';

// A read that depends on a system outside the platform says so in its result, which a route answers.
export type OrganizationsRead<Organization extends { readonly id: string } = ConsoleOrganization> =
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
	readonly home: SetUpTenant | null;
	readonly partners: readonly SetUpTenant[];
	// The Matrix accounts of the bridge's allowlist, which its row holds, in lowercase.
	readonly allowlistedUserIds: ReadonlySet<string>;
}

// An organization's allowlist as its bridge keeps it, with the state of each person's link in each
// tenant their entry names: the bridge's own, as the admin API tells it (`GET /bridges/{id}/allowlist`).
export interface AllowlistRead extends OrganizationBridgeRead {
	readonly entries: readonly AllowlistEntryLinks[];
}

// A page of the trace as the admin API tells it, or why the query asking for it is refused.
export type TraceRead =
	| { readonly kind: 'page'; readonly page: AdminTracePage }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] };

// A certificate of one of LINAGORA's apps, with its end in ISO 8601.
export interface ConsoleCredential {
	readonly credential: PlatformCredential;
	readonly endsAt: string;
	readonly state: CredentialState;
}

// What a console route reads of the platform, and nothing it could change: with `ConsoleChanges`,
// the only doors a route has to the platform's own modules (console/README.md).
export interface ConsoleReads extends StatementReads {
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
	// The agreement of the organization, given or to give, or null for an organization without a bridge.
	readAgreement(organizationId: string): Promise<AgreementView | null>;
	// The certificates of LINAGORA's apps, and when each ends.
	listCredentials(): readonly ConsoleCredential[];
	// The trace as the Twake dashboard reads it: every record in full, and the filters that narrow it.
	readDashboardTrace(query: unknown): Promise<DashboardTraceRead>;
	// The people who made a change of the trace, for the Twake dashboard's filter by person.
	readDashboardTracePeople(query: unknown): Promise<DashboardTracePeopleRead>;
	// The trace of one organization as its admin reads it in Twake Pro: the authors masked and no
	// failure's step or reason.
	readOrganizationTrace(organizationId: string, query: unknown): Promise<OrganizationTraceRead>;
	// The people who acted in one organization, as the mask tells them, for Twake Pro's filter.
	readOrganizationTracePeople(
		organizationId: string,
		query: unknown
	): Promise<OrganizationTracePeopleRead>;
}

export interface ConsoleReadsDeps {
	readonly bridges: BridgeRunnerDeps;
	readonly controlPlane: ControlPlaneApi;
	readonly patterns: OrganizationPatterns;
}

export function makeConsoleReads(deps: ConsoleReadsDeps): ConsoleReads {
	const describeBridge = async (row: BridgeRow): Promise<OrganizationBridgeRead> => ({
		serverName: row.serverName,
		state: computeBridgeState(row.state, deps.bridges.processes.getStatus(row.id)),
		...(await describeTenants(deps.bridges.database, row)),
		allowlistedUserIds: new Set(
			allowlistSchema.parse(row.allowlist).map(({ matrixUserId }) => matrixUserId.toLowerCase())
		)
	});
	const summarizeWithTenants = (row: BridgeRow): Promise<BridgeWithTenants> =>
		summarizeBridgeWithTenants(deps.bridges.database, deps.bridges.processes, row);
	// The organizations the control plane deploys joined with the platform's bridges that are not
	// deleted, each bridge told as `tell` says from what `summarize` reads of its row, or null while
	// the control plane does not answer.
	const listJoined = async <
		Bridge extends BridgeSummary,
		Told extends Pick<ConsoleBridge, 'serverName'>
	>(
		summarize: (row: BridgeRow) => Promise<Bridge>,
		tell: (bridge: Bridge) => Told
	): Promise<JoinedOrganization<Told>[] | null> => {
		const deployments = await readDeployments(deps.controlPlane, deps.bridges.logger);
		if (deployments === null) return null;
		const rows = (await listBridges(deps.bridges.database)).filter(
			({ state }) => state !== 'deleted'
		);
		const bridges = await Promise.all(rows.map(summarize));
		return joinOrganizations(deps.patterns, deployments, bridges, tell);
	};
	return {
		...makeStatementReads(deps),
		listOrganizations: async () => {
			const organizations = await listJoined(
				(row) => summarizeBridge(deps.bridges.processes, row),
				toConsoleBridge
			);
			if (organizations === null) return { kind: 'control plane unavailable' };
			return { kind: 'listed', organizations };
		},
		listOrganizationsWithTenants: async () => {
			const organizations = await listJoined(summarizeWithTenants, toConsoleBridgeWithTenants);
			if (organizations === null) return { kind: 'control plane unavailable' };
			return {
				kind: 'listed',
				organizations: organizations.map(
					({ id, domain, deployment, bridge }): ConsoleOrganizationWithTenants => ({
						id,
						domain,
						deployment,
						bridge
					})
				)
			};
		},
		readOrganizationDetails: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			const bridge = row === null ? null : await summarizeWithTenants(row);
			const deployments = await readDeployments(deps.controlPlane, deps.bridges.logger);
			// What the control plane says is left out when it does not answer: the bridge is all that is
			// told, and an organization with none cannot be told to exist.
			if (deployments === null) {
				if (bridge === null) return { kind: 'control plane unavailable' };
				return {
					kind: 'read',
					organization: {
						id: organizationId,
						domain: null,
						deployment: null,
						bridge: toConsoleBridgeWithTenants(bridge),
						proposal: null,
						controlPlane: 'unavailable'
					}
				};
			}
			const deployment =
				deployments.find(({ organization }) => organization === organizationId) ?? null;
			if (deployment === null && bridge === null) return { kind: 'not found' };
			return {
				kind: 'read',
				organization: {
					...toJoinedOrganization(
						deps.patterns,
						organizationId,
						deployment,
						bridge,
						toConsoleBridgeWithTenants
					),
					controlPlane: 'available'
				}
			};
		},
		readOrganizationBridge: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			return row === null ? null : await describeBridge(row);
		},
		readAllowlist: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			if (row === null) return null;
			return {
				...(await describeBridge(row)),
				entries: await fetchAllowlistLinks(deps.bridges, row)
			};
		},
		readTrace: async (query) => {
			const parsed = parseTraceQuery(query);
			if (parsed.kind === 'invalid') return parsed;
			return {
				kind: 'page',
				page: makeAdminTracePage(await fetchTracePage(deps.bridges.database, parsed.query))
			};
		},
		readOrganizationTenants: (organizationId) =>
			readOrganizationTenants(deps.bridges, organizationId),
		readAgreement: async (organizationId) => {
			const row = await findOrganizationBridge(deps.bridges.database, organizationId);
			if (row === null) return null;
			return describeAgreement(await findAgreement(deps.bridges.database, row.id));
		},
		listCredentials: () =>
			listCredentialEnds(deps.bridges.config).map((end) => ({
				credential: end.credential,
				endsAt: end.endsAt.toISOString(),
				state: computeCredentialState(end)
			})),
		...makeTraceReads(deps.bridges.database),
		...makeOrganizationTraceReads(deps.bridges.database)
	};
}
