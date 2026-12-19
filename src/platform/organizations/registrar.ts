import type { BridgeRegistrations } from '../bridges/registrations.js';
import type { ControlPlaneApi } from './control-plane.js';
import { forceUpdateToItsEnd } from './forced-update.js';
import type { SecretData, SecretsApi } from './kubernetes.js';
import { addAppServiceEntries, removeAppServiceEntries, type AppServiceEntry } from './values.js';

// The Secret each organization's twake-chat values live in, key values.yaml (docs/deploy.md).
const VALUES_KEY = 'values.yaml';
const REGISTRATION_KEY = 'registration.yaml';

// The names the chart mounts the registrations under, as for the development platform's
// organization (docs/deploy.md): one bridge per organization takes them.
const MAIN_ENTRY_NAME = 'twakeTeamsConnect';
const DOUBLE_PUPPET_ENTRY_NAME = 'twakeTeamsConnectDoublePuppet';

export interface OrganizationBridge {
	readonly id: string;
	readonly organizationId: string;
}

// Registers a bridge on its organization's Synapse through the chat control plane's current API:
// its two registrations in Secrets of the organizations' namespace, which the organization's
// twake-chat values name, then a forced update, which renders them (decisions, 2026-12-17),
// followed to the end of the control plane's check of it (decisions, 2026-12-19, #278).
export interface OrganizationRegistrar {
	register(bridge: OrganizationBridge, registrations: BridgeRegistrations): Promise<void>;
	// Takes the bridge's entries out of the organization's values, forces the update that renders
	// them without it and follows it to its end, then deletes its registrations' Secrets, which no
	// render then mounts. A bridge whose entries and Secrets are all gone is no longer registered:
	// nothing changes then. Each part can run again.
	unregister(bridge: OrganizationBridge): Promise<void>;
	// Whether the control plane still deploys the organization's Twake Chat.
	isDeployed(bridge: OrganizationBridge): Promise<boolean>;
}

// The organization is not one the platform can register a bridge on: the control plane deploys no
// Twake Chat for it, or its values name another Teams bridge, or are no mapping the control plane
// can render. The platform then writes nothing.
export class OrganizationRegistrationError extends Error {
	override readonly name = 'OrganizationRegistrationError';
}

export interface OrganizationRegistrarDeps {
	readonly secrets: SecretsApi;
	readonly controlPlane: ControlPlaneApi;
	// How long a forced update may take, from its request to the end of the control plane's check.
	readonly updateTimeoutMs: number;
}

export function makeOrganizationRegistrar(deps: OrganizationRegistrarDeps): OrganizationRegistrar {
	const updateToItsEnd = (organizationId: string, chartVersion: string): Promise<void> =>
		forceUpdateToItsEnd(deps.controlPlane, organizationId, chartVersion, deps.updateTimeoutMs);
	return {
		register: async (bridge, registrations) => {
			const chartVersion = await deps.controlPlane.findChartVersion(bridge.organizationId);
			if (chartVersion === null) {
				throw new OrganizationRegistrationError(
					'The control plane deploys no Twake Chat for the organization'
				);
			}
			const entries = makeAppServiceEntries(bridge.id);
			const labels = {
				'app.kubernetes.io/managed-by': 'twake-teams-connect-platform',
				'twake-teams-connect/bridge': bridge.id
			};
			const valuesName = makeValuesSecretName(bridge.organizationId);
			const addEntries = (current: SecretData | null): SecretData => {
				const changed = addAppServiceEntries(
					current?.[VALUES_KEY] ?? null,
					listAppServiceEntries(bridge.id)
				);
				if (!changed.ok) throw makeValuesRefusal(changed.reason);
				return { ...current, [VALUES_KEY]: changed.yaml };
			};
			// The values are checked before anything is written, so that an organization the platform
			// cannot register a bridge on keeps no Secret of it; the update checks them again.
			addEntries(await deps.secrets.read(valuesName));
			await deps.secrets.write(
				entries.main.secretName,
				{ [REGISTRATION_KEY]: registrations.main },
				labels
			);
			await deps.secrets.write(
				entries.doublePuppet.secretName,
				{ [REGISTRATION_KEY]: registrations.doublePuppet },
				labels
			);
			await deps.secrets.update(valuesName, addEntries);
			await updateToItsEnd(bridge.organizationId, chartVersion);
		},
		unregister: async (bridge) => {
			const entries = listAppServiceEntries(bridge.id);
			const valuesName = makeValuesSecretName(bridge.organizationId);
			const removeEntries = (current: SecretData): { data: SecretData; removed: boolean } => {
				const removal = removeAppServiceEntries(current[VALUES_KEY] ?? null, entries);
				if (!removal.ok) throw makeValuesRefusal(removal.reason);
				return { data: { ...current, [VALUES_KEY]: removal.yaml }, removed: removal.removed };
			};
			// The values are read before anything is written, as for a registration, so that values
			// that name none of the entries stay as they are; the update reads them again.
			const values = await deps.secrets.read(valuesName);
			const named = values !== null && removeEntries(values).removed;
			if (named) {
				await deps.secrets.update(valuesName, (current) => {
					if (current === null) {
						throw new OrganizationRegistrationError(
							"The organization's twake-chat values are gone"
						);
					}
					return removeEntries(current).data;
				});
			}
			// The Secrets go once an update rendered the values without the entries: while one is left,
			// that update may not have come.
			if (!named && !(await hasAnySecret(deps.secrets, entries))) return;
			// An organization the control plane no longer deploys has no Synapse to render again.
			const chartVersion = await deps.controlPlane.findChartVersion(bridge.organizationId);
			if (chartVersion !== null) await updateToItsEnd(bridge.organizationId, chartVersion);
			for (const { secretName } of entries) await deps.secrets.remove(secretName);
		},
		isDeployed: async (bridge) =>
			(await deps.controlPlane.findChartVersion(bridge.organizationId)) !== null
	};
}

// What the platform admin reads when the organization's values cannot take the change.
function makeValuesRefusal(reason: 'not a mapping' | 'entry taken'): OrganizationRegistrationError {
	return new OrganizationRegistrationError(
		reason === 'entry taken'
			? "The organization's twake-chat values name another Teams bridge"
			: "The organization's twake-chat values are not a mapping"
	);
}

async function hasAnySecret(
	secrets: SecretsApi,
	entries: readonly AppServiceEntry[]
): Promise<boolean> {
	for (const { secretName } of entries) {
		if ((await secrets.read(secretName)) !== null) return true;
	}
	return false;
}

export function makeValuesSecretName(organizationId: string): string {
	return `twake-chat-values-${organizationId}`;
}

interface BridgeAppServiceEntries {
	readonly main: AppServiceEntry;
	readonly doublePuppet: AppServiceEntry;
}

function makeAppServiceEntries(bridgeId: string): BridgeAppServiceEntries {
	return {
		main: { name: MAIN_ENTRY_NAME, secretName: `twake-teams-connect-${bridgeId}` },
		doublePuppet: {
			name: DOUBLE_PUPPET_ENTRY_NAME,
			secretName: `twake-teams-connect-${bridgeId}-double-puppet`
		}
	};
}

function listAppServiceEntries(bridgeId: string): AppServiceEntry[] {
	const { main, doublePuppet } = makeAppServiceEntries(bridgeId);
	return [main, doublePuppet];
}
