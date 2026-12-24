import type { DatabaseHandle } from '../../infra/db.js';
import type { BridgeProcesses } from '../bridges/processes.js';
import type { BridgeViewState } from '../bridges/states.js';
import type { BridgeRow } from '../bridges/store.js';
import { summarizeBridge, type BridgeSummary } from '../bridges/summary.js';
import type { OrganizationPatterns } from '../config.js';
import { describeSetUpTenants, type SetUpTenant } from '../connections/setups.js';
import type { Deployment } from '../organizations/control-plane.js';
import { fillPattern } from '../organizations/patterns.js';

// What the console tells of an organization's bridge: where it stands and what it points at, and no
// secret, tenant or allowlist.
export interface ConsoleBridge {
	readonly id: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	readonly state: BridgeViewState;
	readonly failedStep: string | null;
	readonly exitsInRow: number;
	// Its links, broken ones included, or null when its process does not run or does not tell.
	readonly links: number | null;
}

// The values a bridge is created with, which the console proposes and the platform admin corrects:
// a value whose pattern the environment does not set is empty.
export interface BridgeProposal {
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
}

// An organization of the control plane's list, joined with its bridge, which `Bridge` is how an
// application tells it. An organization that the control plane no longer deploys but whose bridge
// is still there has no domain and no deployment.
export interface JoinedOrganization<Bridge> {
	readonly id: string;
	readonly domain: string | null;
	readonly deployment: {
		readonly status: string | null;
		readonly step: string | null;
		readonly suspended: boolean;
	} | null;
	readonly bridge: Bridge | null;
	// What a creation of its bridge is proposed with: for an organization that has none, or whose
	// creation did not end, which a new creation resumes, with the values it was asked with.
	readonly proposal: BridgeProposal | null;
}

// What the console tells of an organization.
export type ConsoleOrganization = JoinedOrganization<ConsoleBridge>;

// An organization's bridge as the Twake dashboard reads it: the console's, with why its failed step
// failed, in the platform's own words, and the tenants it holds, none for a bridge that waits for its
// home tenant.
export interface ConsoleBridgeWithTenants extends ConsoleBridge {
	readonly failedReason: string | null;
	readonly tenants: {
		readonly home: SetUpTenant | null;
		readonly partners: readonly SetUpTenant[];
	};
}

// A bridge's summary with the tenants its row holds, and the reason of its failed step, which the
// Twake dashboard's reads tell it from.
export interface BridgeWithTenants extends BridgeSummary {
	readonly failedReason: string | null;
	readonly tenants: ConsoleBridgeWithTenants['tenants'];
}

// An organization as the Twake dashboard's list tells it: the console's, with each bridge's tenants
// and without the values a creation is proposed with, which one organization's page asks for.
export type ConsoleOrganizationWithTenants = Omit<
	JoinedOrganization<ConsoleBridgeWithTenants>,
	'proposal'
>;

// One organization as the Twake dashboard reads it, with the proposal and whether the control plane
// answered: when it did not, the organization's bridge is all that is told of it.
export interface ConsoleOrganizationDetails extends JoinedOrganization<ConsoleBridgeWithTenants> {
	readonly controlPlane: 'available' | 'unavailable';
}

// The bridge's own state that a creation resumes from.
const RESUMABLE_STATE: BridgeViewState = 'creating';

export function computeProposal(
	patterns: OrganizationPatterns,
	deployment: Deployment
): BridgeProposal {
	const values = { organization: deployment.organization, domain: deployment.domain };
	const fill = (pattern: string | null): string =>
		pattern === null ? '' : fillPattern(pattern, values);
	return {
		serverName: deployment.domain,
		homeserverUrl: fill(patterns.homeserverUrl),
		twakeChatUrl: fill(patterns.twakeChatUrl)
	};
}

export function toConsoleBridge(bridge: BridgeSummary): ConsoleBridge {
	return {
		id: bridge.id,
		serverName: bridge.serverName,
		homeserverUrl: bridge.homeserverUrl,
		twakeChatUrl: bridge.twakeChatUrl,
		state: bridge.state,
		failedStep: bridge.failedStep,
		exitsInRow: bridge.exitsInRow,
		links: bridge.links
	};
}

function computeProposalFor(
	patterns: OrganizationPatterns,
	deployment: Deployment | null,
	bridge: BridgeSummary | null
): BridgeProposal | null {
	if (bridge === null) return deployment === null ? null : computeProposal(patterns, deployment);
	return bridge.state === RESUMABLE_STATE
		? {
				serverName: bridge.serverName,
				homeserverUrl: bridge.homeserverUrl,
				twakeChatUrl: bridge.twakeChatUrl
			}
		: null;
}

// The tenants a bridge's row holds, each with how it was set up, as the Twake dashboard tells them:
// none for a bridge that waits for its home tenant.
export async function describeTenants(
	database: DatabaseHandle,
	row: BridgeRow
): Promise<ConsoleBridgeWithTenants['tenants']> {
	const { home, partners } = await describeSetUpTenants(database, row);
	return { home: home ?? null, partners };
}

// A bridge's summary with the tenants its row holds, from which the Twake dashboard's reads and its
// creation tell the bridge.
export async function summarizeBridgeWithTenants(
	database: DatabaseHandle,
	processes: BridgeProcesses,
	row: BridgeRow
): Promise<BridgeWithTenants> {
	return {
		...(await summarizeBridge(processes, row)),
		failedReason: row.failedReason,
		tenants: await describeTenants(database, row)
	};
}

export function toConsoleBridgeWithTenants(bridge: BridgeWithTenants): ConsoleBridgeWithTenants {
	return { ...toConsoleBridge(bridge), failedReason: bridge.failedReason, tenants: bridge.tenants };
}

// One organization, from its deployment and its bridge, either of which may be missing, with the
// bridge told as `tell` says.
export function toJoinedOrganization<Bridge extends BridgeSummary, Told>(
	patterns: OrganizationPatterns,
	id: string,
	deployment: Deployment | null,
	bridge: Bridge | null,
	tell: (bridge: Bridge) => Told
): JoinedOrganization<Told> {
	return {
		id,
		domain: deployment?.domain ?? null,
		deployment:
			deployment === null
				? null
				: {
						status: deployment.status,
						step: deployment.currentStep,
						suspended: deployment.suspended
					},
		bridge: bridge === null ? null : tell(bridge),
		proposal: computeProposalFor(patterns, deployment, bridge)
	};
}

// The organizations the control plane deploys, each with its bridge if it has one, and the bridges
// whose organization it no longer deploys, which a platform admin still has to see. Ordered by
// domain, then by id, which the bridge's server name stands in for where there is no domain.
export function joinOrganizations<
	Bridge extends BridgeSummary,
	Told extends Pick<ConsoleBridge, 'serverName'>
>(
	patterns: OrganizationPatterns,
	deployments: readonly Deployment[],
	bridges: readonly Bridge[],
	tell: (bridge: Bridge) => Told
): JoinedOrganization<Told>[] {
	const bridgeOf = new Map(bridges.map((bridge) => [bridge.organizationId, bridge]));
	const deployed = new Set(deployments.map(({ organization }) => organization));
	const joined = [
		...deployments.map((deployment) =>
			toJoinedOrganization(
				patterns,
				deployment.organization,
				deployment,
				bridgeOf.get(deployment.organization) ?? null,
				tell
			)
		),
		...bridges
			.filter(({ organizationId }) => !deployed.has(organizationId))
			.map((bridge) => toJoinedOrganization(patterns, bridge.organizationId, null, bridge, tell))
	];
	const sortKey = ({ domain, bridge, id }: JoinedOrganization<Told>): string =>
		`${domain ?? bridge?.serverName ?? ''}\u0000${id}`;
	return joined.sort((a, b) => sortKey(a).localeCompare(sortKey(b), 'en'));
}
