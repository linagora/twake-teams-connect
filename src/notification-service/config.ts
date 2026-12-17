import { z } from 'zod';

import {
	checkServicePorts,
	httpUrl,
	listInvalidSettings,
	serviceShape,
	setting,
	tenantId,
	toServiceSettings,
	twakeChatShape,
	type ServiceSettings,
	type SettingsResult
} from '../config.js';

// Synapse calls an HTTP pusher's push gateway only at this path (spec #188, Synapse v1.160.0).
export const PUSH_GATEWAY_PATH = '/_matrix/push/v1/notify';

// The notification service reads none of the bridge's own settings: a sponsor runs it alone. It
// shares their names with the bridge's where they mean the same.
const notificationServiceSchema = z
	.object({
		...serviceShape,
		...twakeChatShape,
		HOME_TENANT_ID: setting(tenantId),
		TEAMS_APP_CATALOG_ID: setting(z.guid('Not an app id')),
		TEAMS_TAB_ENTITY_ID: setting(z.string().min(1).default('twake-chat')),
		PUSH_GATEWAY_URL: setting(
			httpUrl.refine((url) => new URL(url).pathname === PUSH_GATEWAY_PATH, {
				error: `Path is not ${PUSH_GATEWAY_PATH}`
			})
		)
	})
	.superRefine(checkServicePorts);

// The sponsor's homeserver, which vouches for the OpenID tokens of its users.
export interface Homeserver {
	readonly url: string;
	// The server name in its users' ids.
	readonly name: string;
}

// What a deep link to the Twake Chat tab names: the app id the Teams admin center gives the Teams
// app in the org catalog, not the manifest's (spec #188), and the tab's entity id in the manifest.
export interface TeamsAppTab {
	readonly catalogAppId: string;
	readonly entityId: string;
}

// Its `microsoft` client is the Teams app's Microsoft Entra app, a confidential client of the home
// tenant.
export interface NotificationServiceConfig extends ServiceSettings {
	readonly homeTenantId: string;
	readonly tab: TeamsAppTab;
	readonly homeserver: Homeserver;
	// The Twake Chat web client's origin, the only one the pairing route answers.
	readonly twakeChatOrigin: string;
	// Where the homeserver calls the service's push gateway, which each pusher names.
	readonly pushGatewayUrl: string;
	// The port of the simulator's control surface, when the simulator plays Microsoft.
	readonly simulatorPort: number;
}

export function loadNotificationServiceConfig(
	env: NodeJS.ProcessEnv
): SettingsResult<NotificationServiceConfig> {
	const parsed = notificationServiceSchema.safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
	const values = parsed.data;
	return {
		ok: true,
		value: {
			...toServiceSettings(values),
			homeTenantId: values.HOME_TENANT_ID,
			tab: { catalogAppId: values.TEAMS_APP_CATALOG_ID, entityId: values.TEAMS_TAB_ENTITY_ID },
			homeserver: { url: values.HOMESERVER_URL, name: values.HOMESERVER_NAME },
			twakeChatOrigin: new URL(values.TWAKE_CHAT_URL).origin,
			pushGatewayUrl: values.PUSH_GATEWAY_URL,
			simulatorPort: values.SIMULATOR_PORT
		}
	};
}
