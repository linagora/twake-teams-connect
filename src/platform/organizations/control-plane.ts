import { z } from 'zod';

import type { ControlPlane } from '../config.js';

const REQUEST_TIMEOUT_MS = 15_000;

// Twake Workplace's chat control plane, with its operations token and the actor its audit names
// (twake-chat-control-plane's README, routes and ops-auth middleware, read 2026-12-18).
export interface ControlPlaneApi {
	// The twake-chat chart version the organization runs, null when the control plane deploys no
	// Twake Chat for it.
	findChartVersion(organizationId: string): Promise<string | null>;
	// Renders the organization's Synapse again at that version, which loads the application
	// services its values name.
	forceUpdate(organizationId: string, chartVersion: string): Promise<void>;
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

const deploymentSummaries = z.array(
	z.looseObject({ organization: z.string(), chartVersion: z.string().nullable().optional() })
);

export function makeControlPlaneApi(controlPlane: ControlPlane): ControlPlaneApi {
	const headers = {
		authorization: `Bearer ${controlPlane.opsToken}`,
		// As Twake Workplace's dashboard sends it.
		'x-actor': encodeURIComponent(controlPlane.actor),
		accept: 'application/json'
	};
	const base = controlPlane.url.endsWith('/') ? controlPlane.url : `${controlPlane.url}/`;
	return {
		findChartVersion: async (organizationId) => {
			const listed = await fetch(new URL('deployments', base), {
				headers,
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
			});
			const summaries = listed.ok ? deploymentSummaries.safeParse(await listed.json()) : null;
			if (summaries === null || !summaries.success) {
				throw new ControlPlaneError('the list of deployments', listed.status);
			}
			const found = summaries.data.find((summary) => summary.organization === organizationId);
			return found?.chartVersion ?? null;
		},
		forceUpdate: async (organizationId, chartVersion) => {
			const updated = await fetch(
				new URL(`deployment/${encodeURIComponent(organizationId)}/update`, base),
				{
					method: 'POST',
					headers: { ...headers, 'content-type': 'application/json' },
					body: JSON.stringify({ app: 'twake-chat', version: chartVersion, force: true }),
					signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
				}
			);
			if (updated.status !== 202 && updated.status !== 200) {
				throw new ControlPlaneError('the forced update', updated.status);
			}
		}
	};
}
