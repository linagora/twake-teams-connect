import type { BridgeRegistrations } from '../bridges/registrations.js';
import type { ControlPlaneApi } from './control-plane.js';
import type { SecretData, SecretsApi } from './kubernetes.js';
import { addAppServiceEntries, type AppServiceEntry } from './values.js';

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
// twake-chat values name, then a forced update, which renders them (decisions, 2026-12-17).
export interface OrganizationRegistrar {
	register(bridge: OrganizationBridge, registrations: BridgeRegistrations): Promise<void>;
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
}

export function makeOrganizationRegistrar(deps: OrganizationRegistrarDeps): OrganizationRegistrar {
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
			const entryList = [entries.main, entries.doublePuppet];
			const addEntries = (current: SecretData | null): SecretData => {
				const changed = addAppServiceEntries(current?.[VALUES_KEY] ?? null, entryList);
				if (!changed.ok) {
					throw new OrganizationRegistrationError(
						changed.reason === 'entry taken'
							? "The organization's twake-chat values name another Teams bridge"
							: "The organization's twake-chat values are not a mapping"
					);
				}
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
			await deps.controlPlane.forceUpdate(bridge.organizationId, chartVersion);
		}
	};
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
