import type { BridgeRegistrations } from '../bridges/registrations.js';
import {
	RegistrationRefusedError,
	type ControlPlaneApi,
	type OrganizationBridge
} from './control-plane.js';
import { changeRegistrationToItsEnd } from './forced-update.js';

// Registers a bridge on its organization's Synapse through the chat control plane, which keeps
// the bridge's two registrations and renders the Synapse with them (decisions, 2026-12-23), each
// change followed to the end of the control plane's check of it (decisions, 2026-12-19, #278).
export interface OrganizationRegistrar {
	register(
		bridge: OrganizationBridge,
		registrations: BridgeRegistrations,
		record: RegistrationRecord
	): Promise<void>;
	// Takes the bridge off the organization's Synapse, then deletes its registrations, which no
	// render then uses. A bridge that is not registered gets no update, but the control plane is
	// asked all the same, and refuses while the organization is suspended or its last deployment did
	// not succeed (decisions, 2026-12-24): a caller asks it for a bridge that may be registered alone
	// (decisions, 2026-12-31). Each part can run again.
	unregister(bridge: OrganizationBridge): Promise<void>;
	isDeployed(bridge: OrganizationBridge): Promise<boolean>;
}

// What the platform keeps of whether the control plane may hold a bridge's registrations, which
// `register` writes around each call that may register it (decisions, 2026-12-31).
export interface RegistrationRecord {
	// Saved before the call, whatever its answer: a call whose answer is lost may have registered the
	// bridge, and a platform that stops meanwhile must find it saved.
	beforeAsking(): Promise<void>;
	// Saved once the control plane refused the call, which registered nothing.
	afterRefusal(): Promise<void>;
}

export class OrganizationRegistrationError extends Error {
	override readonly name = 'OrganizationRegistrationError';
}

export interface OrganizationRegistrarDeps {
	readonly controlPlane: ControlPlaneApi;
	// How long a forced update may take, from its request to the end of the control plane's check.
	readonly updateTimeoutMs: number;
}

export function makeOrganizationRegistrar({
	controlPlane,
	updateTimeoutMs
}: OrganizationRegistrarDeps): OrganizationRegistrar {
	return {
		register: async (bridge, registrations, record) => {
			if (!(await controlPlane.isDeployed(bridge.organizationId))) {
				throw new OrganizationRegistrationError(
					'The control plane deploys no Twake Chat for the organization'
				);
			}
			await changeRegistrationToItsEnd(
				controlPlane,
				bridge.organizationId,
				{
					ask: async () => {
						await record.beforeAsking();
						const answer = await controlPlane.registerBridge(bridge, registrations);
						if (answer.kind === 'refused') await record.afterRefusal();
						return answer;
					},
					asksOnceFailed: false
				},
				updateTimeoutMs
			);
		},
		unregister: async (bridge) => {
			if (await controlPlane.isDeployed(bridge.organizationId)) {
				await changeRegistrationToItsEnd(
					controlPlane,
					bridge.organizationId,
					{ ask: () => controlPlane.unregisterBridge(bridge), asksOnceFailed: true },
					updateTimeoutMs
				);
				// Another operation of the control plane's may have begun since that update ended.
				await changeRegistrationToItsEnd(
					controlPlane,
					bridge.organizationId,
					{ ask: () => controlPlane.deleteRegistrations(bridge), asksOnceFailed: false },
					updateTimeoutMs
				);
				return;
			}
			// An organization the control plane no longer deploys has no status to follow.
			await controlPlane.unregisterBridge(bridge);
			const answer = await controlPlane.deleteRegistrations(bridge);
			if (answer.kind === 'refused') throw new RegistrationRefusedError(answer.reason);
		},
		isDeployed: (bridge) => controlPlane.isDeployed(bridge.organizationId)
	};
}
