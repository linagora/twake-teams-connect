import { z } from 'zod';

import type { ControlPlane } from '../config.js';

const REQUEST_TIMEOUT_MS = 15_000;

// An organization's Twake Chat deployment, as the control plane's status gives it: its state, as
// succeeded, verifying or failed, the step it is at, and when it last deployed the chart.
export interface DeploymentStatus {
	readonly status: string;
	readonly currentStep: string | null;
	readonly deployedAt: string | null;
}

// An organization's deployment as the control plane lists it, with the fields the console shows and
// no other: the organization's id, the domain it is deployed for, how its deployment stands and the
// step it is at, and whether the control plane holds the organization suspended (the list of the
// control plane's deployments, `listDeploymentSummaries` of services/deployments/index.ts in
// linagora/twake-workplace-private, read 2026-12-20).
export interface Deployment {
	readonly organization: string;
	readonly domain: string;
	readonly status: string | null;
	readonly currentStep: string | null;
	readonly suspended: boolean;
}

// What a forced update got: taken, or refused with 409 while the control plane deploys or checks
// another update of the organization, which holds it in a state other than succeeded.
export type ForcedUpdateAnswer = 'accepted' | 'busy';

// Twake Workplace's chat control plane, with its operations token and the actor its audit names
// (twake-chat-control-plane's README, routes and ops-auth middleware, read 2026-12-18).
export interface ControlPlaneApi {
	// The twake-chat chart version the organization runs, null when the control plane deploys no
	// Twake Chat for it.
	findChartVersion(organizationId: string): Promise<string | null>;
	// The organizations the control plane deploys, its deleted ones left out, in its own order.
	listDeployments(): Promise<readonly Deployment[]>;
	// The organization's deployment as the control plane's status route gives it (5.3.24's source,
	// its deployments' routes and status controller, read 2026-12-19).
	fetchDeploymentStatus(organizationId: string): Promise<DeploymentStatus>;
	// Renders the organization's Synapse again at that version, which loads the application
	// services its values name, once the control plane takes it.
	forceUpdate(organizationId: string, chartVersion: string): Promise<ForcedUpdateAnswer>;
}

// A call the control plane answered with an unexpected status. Its message names the call and the
// status, never the answer's body; its statusCode is what an error's summary reads.
export class ControlPlaneError extends Error {
	override readonly name = 'ControlPlaneError';
	constructor(
		operation: string,
		readonly statusCode: number
	) {
		super(`The control plane answered ${statusCode} to ${operation}`);
	}
}

const chartVersions = z.array(
	z.looseObject({ organization: z.string(), chartVersion: z.string().nullable().optional() })
);

// A state and a step are short names, which a step's failure shows: a longer one is no status.
const shortName = z.string().max(64);

// The control plane's columns for them are nullable, and its list tells a tenant that was never
// suspended as not suspended.
const deployments = z.array(
	z.looseObject({
		organization: z.string(),
		domain: z.string(),
		status: shortName.nullish(),
		currentStep: shortName.nullish(),
		suspended: z.boolean().optional()
	})
);

const deploymentStatus = z.looseObject({
	chat: z.looseObject({
		status: shortName,
		currentStep: shortName.nullish(),
		deployedAt: shortName.nullish()
	})
});

export function makeControlPlaneApi(controlPlane: ControlPlane): ControlPlaneApi {
	const headers = {
		authorization: `Bearer ${controlPlane.opsToken}`,
		// As Twake Workplace's dashboard sends it.
		'x-actor': encodeURIComponent(controlPlane.actor),
		accept: 'application/json'
	};
	const base = controlPlane.url.endsWith('/') ? controlPlane.url : `${controlPlane.url}/`;
	const deploymentUrl = (organizationId: string, action: string): URL =>
		new URL(`deployment/${encodeURIComponent(organizationId)}/${action}`, base);
	// The list of deployments, read as the schema asks.
	const fetchList = async <Item extends z.ZodType>(
		schema: z.ZodArray<Item>
	): Promise<z.output<z.ZodArray<Item>>> => {
		const listed = await fetch(new URL('deployments', base), {
			headers,
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
		const summaries = listed.ok ? schema.safeParse(await listed.json()) : null;
		if (summaries === null || !summaries.success) {
			throw new ControlPlaneError('the list of deployments', listed.status);
		}
		return summaries.data;
	};
	return {
		findChartVersion: async (organizationId) => {
			const found = (await fetchList(chartVersions)).find(
				(summary) => summary.organization === organizationId
			);
			return found?.chartVersion ?? null;
		},
		listDeployments: async () =>
			(await fetchList(deployments)).map(
				({ organization, domain, status, currentStep, suspended }): Deployment => ({
					organization,
					domain,
					status: status ?? null,
					currentStep: currentStep ?? null,
					suspended: suspended ?? false
				})
			),
		fetchDeploymentStatus: async (organizationId) => {
			const read = await fetch(deploymentUrl(organizationId, 'status'), {
				headers,
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
			});
			const parsed = read.ok ? deploymentStatus.safeParse(await read.json()) : null;
			if (parsed === null || !parsed.success) {
				throw new ControlPlaneError("the deployment's status", read.status);
			}
			const { status, currentStep, deployedAt } = parsed.data.chat;
			return { status, currentStep: currentStep ?? null, deployedAt: deployedAt ?? null };
		},
		forceUpdate: async (organizationId, chartVersion) => {
			const updated = await fetch(deploymentUrl(organizationId, 'update'), {
				method: 'POST',
				headers: { ...headers, 'content-type': 'application/json' },
				body: JSON.stringify({ app: 'twake-chat', version: chartVersion, force: true }),
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
			});
			if (updated.status === 409) return 'busy';
			if (updated.status !== 202 && updated.status !== 200) {
				throw new ControlPlaneError('the forced update', updated.status);
			}
			return 'accepted';
		}
	};
}
