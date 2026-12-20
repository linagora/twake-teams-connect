import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { listBridges } from '../bridges/store.js';
import { summarizeBridge } from '../bridges/summary.js';
import type { OrganizationPatterns } from '../config.js';
import type { ControlPlaneApi } from '../organizations/control-plane.js';
import { readDeployments } from './deployments.js';
import { joinOrganizations, type ConsoleOrganization } from './organizations.js';

// What a console route reads of the platform, and nothing it could change: with `ConsoleChanges`,
// the only doors a route has to the platform's own modules (console/README.md). A read that depends
// on a system outside the platform says so in its result, which a route answers.
export type OrganizationsRead =
	| { readonly kind: 'listed'; readonly organizations: readonly ConsoleOrganization[] }
	| { readonly kind: 'control plane unavailable' };

export interface ConsoleReads {
	// The organizations the chat control plane deploys, joined with the platform's bridges.
	listOrganizations(): Promise<OrganizationsRead>;
}

export interface ConsoleReadsDeps {
	readonly bridges: BridgeRunnerDeps;
	readonly controlPlane: ControlPlaneApi;
	readonly patterns: OrganizationPatterns;
}

export function makeConsoleReads(deps: ConsoleReadsDeps): ConsoleReads {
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
		}
	};
}
