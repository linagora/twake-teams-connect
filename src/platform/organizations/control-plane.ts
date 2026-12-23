import { z } from 'zod';

import type { BridgeRegistrations } from '../bridges/registrations.js';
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

// A bridge's place on the control plane: its id names its two registrations there.
export interface OrganizationBridge {
	readonly id: string;
	readonly organizationId: string;
}

// The control plane refuses a change with 409 while it deploys or checks another update of the
// organization, and for good when the organization cannot take the change, as when it has another
// Teams bridge.
export type RegistrationChange =
	| { readonly kind: 'accepted' }
	| { readonly kind: 'nothing to update' }
	| { readonly kind: 'refused'; readonly reason: string };

// Twake Workplace's chat control plane, with the token it gives the platform, which opens these
// calls alone, and the actor its audit names (twake-chat-control-plane's deployments' routes and
// controllers, at 6574d8372, read 2026-12-23).
export interface ControlPlaneApi {
	// Whether the control plane deploys a Twake Chat for the organization.
	isDeployed(organizationId: string): Promise<boolean>;
	// The organizations the control plane deploys, its deleted ones left out, in its own order.
	listDeployments(): Promise<readonly Deployment[]>;
	// The organization's deployment as the control plane's status route gives it (5.3.24's source,
	// its deployments' routes and status controller, read 2026-12-19).
	fetchDeploymentStatus(organizationId: string): Promise<DeploymentStatus>;
	// Puts the bridge's two registrations on the organization's Synapse. The same ones can be put
	// again; others only once unregisterBridge and deleteRegistrations took the first away.
	registerBridge(
		bridge: OrganizationBridge,
		registrations: BridgeRegistrations
	): Promise<RegistrationChange>;
	// Takes the bridge off the organization's Synapse. The control plane keeps its registrations,
	// which the Synapse uses until the update ends. An organization whose deployment failed gets no
	// update: the deployment team's retry then renders it without the bridge.
	unregisterBridge(bridge: OrganizationBridge): Promise<RegistrationChange>;
	// Deletes the registrations of a bridge that no Synapse uses anymore, which needs no update.
	deleteRegistrations(bridge: OrganizationBridge): Promise<RegistrationChange>;
}

// Its message carries the control plane's reason, which names the organization, its chart version
// or the bridge, and no value of theirs.
export class RegistrationRefusedError extends Error {
	override readonly name = 'RegistrationRefusedError';
	constructor(reason: string) {
		super(`The control plane refused the change: ${reason}`);
	}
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

const refusal = z.looseObject({ error: z.string().min(1).max(300) });

const deploymentStatus = z.looseObject({
	chat: z.looseObject({
		status: shortName,
		currentStep: shortName.nullish(),
		deployedAt: shortName.nullish()
	})
});

export function makeControlPlaneApi(controlPlane: ControlPlane): ControlPlaneApi {
	const headers = {
		authorization: `Bearer ${controlPlane.token}`,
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
	const bridgeUrl = (bridge: OrganizationBridge): URL =>
		deploymentUrl(bridge.organizationId, `teams-bridges/${encodeURIComponent(bridge.id)}`);
	const changeRegistration = async (
		operation: string,
		url: URL,
		request: RequestInit
	): Promise<RegistrationChange> => {
		const answer = await fetch(url, {
			...request,
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		});
		if (answer.status === 202) return { kind: 'accepted' };
		if (answer.status === 200) return { kind: 'nothing to update' };
		if (answer.status === 409) return { kind: 'refused', reason: await readRefusal(answer) };
		throw new ControlPlaneError(operation, answer.status);
	};
	return {
		isDeployed: async (organizationId) =>
			(await fetchList(chartVersions)).some(
				({ organization, chartVersion }) =>
					organization === organizationId && typeof chartVersion === 'string'
			),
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
		registerBridge: (bridge, registrations) =>
			changeRegistration('the registration of the bridge', bridgeUrl(bridge), {
				method: 'PUT',
				headers: { ...headers, 'content-type': 'application/json' },
				body: JSON.stringify({
					registration: registrations.main,
					doublePuppetRegistration: registrations.doublePuppet
				})
			}),
		unregisterBridge: (bridge) =>
			changeRegistration('the unregistration of the bridge', bridgeUrl(bridge), {
				method: 'DELETE',
				headers
			}),
		deleteRegistrations: (bridge) =>
			changeRegistration(
				"the deletion of the bridge's registrations",
				new URL(`${bridgeUrl(bridge).href}/registrations`),
				{ method: 'DELETE', headers }
			)
	};
}

async function readRefusal(answer: Response): Promise<string> {
	const parsed = refusal.safeParse(await answer.json().catch(() => null));
	return parsed.success ? parsed.data.error : 'it gave no reason';
}
