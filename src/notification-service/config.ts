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

// The Twake Chat tab's entity id, which the Teams app's manifest declares and each deep link to the
// tab names: at most 64 characters in the manifest (Microsoft's schema of manifest 1.17, read
// 2026-12-17).
const tabEntityId = setting(z.string().min(1).max(64).default('twake-chat'));

// The notification service reads none of the bridge's own settings: a sponsor runs it alone. It
// shares their names with the bridge's where they mean the same.
const notificationServiceSchema = z
	.object({
		...serviceShape,
		...twakeChatShape,
		HOME_TENANT_ID: setting(tenantId),
		TEAMS_APP_CATALOG_ID: setting(z.guid('Not an app id')),
		TEAMS_TAB_ENTITY_ID: tabEntityId,
		PUSH_GATEWAY_URL: setting(
			httpUrl.refine((url) => new URL(url).pathname === PUSH_GATEWAY_PATH, {
				error: `Path is not ${PUSH_GATEWAY_PATH}`
			})
		),
		// Three days by default, well past the homeserver's 24 hours of pushing again what got no
		// answer (spec #188, Synapse v1.160.0).
		ACTIVITY_NOTIFICATION_RETENTION_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(3 * 24 * 60 * 60)
		),
		// Ten minutes by default: a later activity notification misleads (spec #188).
		ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(10 * 60)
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
	// How long after its push an activity notification that has an outcome is kept.
	readonly activityNotificationRetentionMs: number;
	// How long after its push an activity notification may still go: past that, it is dropped.
	readonly activityNotificationMaxAgeMs: number;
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
			activityNotificationRetentionMs: values.ACTIVITY_NOTIFICATION_RETENTION_SECONDS * 1_000,
			activityNotificationMaxAgeMs: values.ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS * 1_000,
			simulatorPort: values.SIMULATOR_PORT
		}
	};
}

// Teams accesses a tab's pages over HTTPS (Microsoft's page apps-package, updated 2026-06-30, read
// 2026-12-17); the publisher's pages that the manifest links to take HTTPS too.
const httpsUrl = z.url({ protocol: /^https$/, error: 'Not an https URL' });

// The Teams app package is written from these, apart from the notification service's other settings
// (#198). It takes their names for the Microsoft Entra app, the Twake Chat web client and the tab's
// entity id.
const teamsAppPackageSchema = z
	.object({
		MICROSOFT_CLIENT_ID: serviceShape.MICROSOFT_CLIENT_ID,
		TWAKE_CHAT_URL: twakeChatShape.TWAKE_CHAT_URL,
		TEAMS_TAB_ENTITY_ID: tabEntityId,
		// The Twake Chat web client's URL, with the marker that tells the client it runs in Teams. The
		// manifest's valid domain and the Application ID URI take its domain, and Microsoft's pages
		// say nothing of a port in either (read 2026-12-17).
		TEAMS_TAB_CONTENT_URL: setting(
			httpsUrl.refine((url) => new URL(url).port === '', { error: 'Has a port' })
		),
		// Teams takes an app's version as MAJOR.MINOR.PATCH (Microsoft's schema of manifest 1.17, read
		// 2026-12-17); each new package of the app raises it.
		TEAMS_APP_VERSION: setting(
			z
				.string()
				.regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u, 'Not a version such as 1.0.0')
				.default('1.0.0')
		),
		TEAMS_APP_PRIVACY_URL: setting(httpsUrl),
		TEAMS_APP_TERMS_URL: setting(httpsUrl)
	})
	.superRefine(
		(values, context) => {
			// The pairing route answers the Twake Chat web client's origin only.
			if (new URL(values.TEAMS_TAB_CONTENT_URL).origin !== new URL(values.TWAKE_CHAT_URL).origin) {
				context.addIssue({
					code: 'custom',
					path: ['TEAMS_TAB_CONTENT_URL'],
					message: 'Not on the origin of TWAKE_CHAT_URL'
				});
			}
		},
		// Zod runs it after a failed check of a URL too, which a URL that does not parse would throw
		// on, and which another problem with the tab's URL already explains.
		{ when: (payload) => payload.issues.length === 0 }
	);

export interface TeamsAppPackageSettings {
	// The Teams app's Microsoft Entra app, whose client id is the Teams app's id too.
	readonly clientId: string;
	// The domain is the content URL's, in lowercase, which both the manifest's valid domain and the
	// Application ID URI take.
	readonly tab: { readonly entityId: string; readonly contentUrl: string; readonly domain: string };
	readonly version: string;
	// The privacy statement and terms of use of the organization that runs the notification service.
	readonly privacyUrl: string;
	readonly termsOfUseUrl: string;
}

export function loadTeamsAppPackageSettings(
	env: NodeJS.ProcessEnv
): SettingsResult<TeamsAppPackageSettings> {
	const parsed = teamsAppPackageSchema.safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
	const values = parsed.data;
	return {
		ok: true,
		value: {
			clientId: values.MICROSOFT_CLIENT_ID,
			tab: {
				entityId: values.TEAMS_TAB_ENTITY_ID,
				contentUrl: values.TEAMS_TAB_CONTENT_URL,
				domain: new URL(values.TEAMS_TAB_CONTENT_URL).hostname
			},
			version: values.TEAMS_APP_VERSION,
			privacyUrl: values.TEAMS_APP_PRIVACY_URL,
			termsOfUseUrl: values.TEAMS_APP_TERMS_URL
		}
	};
}
