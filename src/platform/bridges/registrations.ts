import {
	makeOrganizationDoublePuppetRegistration,
	makeRegistration,
	renderRegistrationYaml
} from '../../homeserver/registration.js';
import type { BridgeSecrets } from './secrets.js';

// Each organization has a Synapse of its own: every bridge keeps the bridge's defaults.
export const APPSERVICE_ID = 'teams-connect';
export const BOT_LOCALPART = 'teamsbot';
export const GHOST_LOCALPART_PREFIX = 'teams_';

// A bridge's two registrations, as the organization's Synapse loads them.
export interface BridgeRegistrations {
	readonly main: string;
	readonly doublePuppet: string;
}

export interface RegisteredBridge {
	readonly serverName: string;
	// Where the organization's Synapse sends the bridge's transactions.
	readonly appserviceUrl: string;
}

export function renderBridgeRegistrations(
	bridge: RegisteredBridge,
	secrets: BridgeSecrets
): BridgeRegistrations {
	return {
		main: renderRegistrationYaml(
			makeRegistration({
				homeserverName: bridge.serverName,
				appserviceId: APPSERVICE_ID,
				appserviceUrl: bridge.appserviceUrl,
				asToken: secrets.asToken,
				hsToken: secrets.hsToken,
				botLocalpart: BOT_LOCALPART,
				ghostLocalpartPrefix: GHOST_LOCALPART_PREFIX
			})
		),
		doublePuppet: renderRegistrationYaml(
			makeOrganizationDoublePuppetRegistration({
				appserviceId: APPSERVICE_ID,
				botLocalpart: BOT_LOCALPART,
				doublePuppetToken: secrets.doublePuppetToken,
				homeserverName: bridge.serverName,
				hsToken: secrets.doublePuppetHsToken
			})
		)
	};
}
