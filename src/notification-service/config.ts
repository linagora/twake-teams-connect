import { z } from 'zod';

import {
	checkServicePorts,
	httpUrl,
	listFailedParses,
	listInvalidSettings,
	postgresUrl,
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

// The id by which a deep link names the Teams app: in the tenant's org catalog, or, for an app of the
// Teams Store, in its manifest.
export const teamsAppCatalogId = z.guid('Not an app id').transform((id) => id.toLowerCase());

// The Twake Chat tab's entity id, which the Teams app's manifest declares and each deep link to the
// tab names: at most 64 characters in the manifest (Microsoft's schema of manifest 1.17, read
// 2026-12-17).
const tabEntityId = setting(z.string().min(1).max(64).default('twake-chat'));

// The notification service reads none of the bridge's own settings, since it runs without one. It
// shares their names with the bridge's where they mean the same.
const notificationServiceSchema = z
	.object({
		...serviceShape,
		TWAKE_CHAT_URL: twakeChatShape.TWAKE_CHAT_URL,
		// A client secret does not tell its own end, as a certificate does: without this day, nothing
		// warns before it (#553).
		MICROSOFT_CLIENT_SECRET_ENDS_ON: setting(
			z.iso
				.date('Not a day such as 2027-11-29')
				.transform((day) => new Date(day))
				.optional()
		),
		TEAMS_APP_CATALOG_ID: setting(teamsAppCatalogId),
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
		),
		// A year by default (spec #495, "The end of a pairing"): a session in use gets a push sooner, if
		// only of a count of unread rooms.
		PAIRING_MAX_IDLE_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(365 * 24 * 60 * 60)
		)
	})
	.superRefine(checkServicePorts);

// The home tenant of a service that serves one alone, and its homeserver.
const homeTenantShape = {
	HOME_TENANT_ID: setting(tenantId.optional()),
	HOMESERVER_URL: setting(httpUrl.optional()),
	HOMESERVER_NAME: setting(z.string().optional())
};
const HOMESERVER_KEYS = ['HOMESERVER_URL', 'HOMESERVER_NAME'] as const;

// The settings name the service's only home tenant with its homeserver, or else the tenant that
// registers the Teams app's Microsoft Entra app, and the tenant registry is then the database's (ADR
// 0014). Read apart from the other settings, so that this choice shows among their problems.
const tenantRegistrySchema = z
	.object({ ...homeTenantShape, MICROSOFT_APP_TENANT_ID: setting(tenantId.optional()) })
	.superRefine(checkTenantRegistry);

type TenantRegistryValues = Partial<
	Record<keyof typeof homeTenantShape | 'MICROSOFT_APP_TENANT_ID', string | undefined>
>;

function checkTenantRegistry(env: TenantRegistryValues, context: z.RefinementCtx): void {
	const fail = (key: string, message: string): void => {
		context.addIssue({ code: 'custom', path: [key], message });
	};
	if (env.MICROSOFT_APP_TENANT_ID !== undefined) {
		(['HOME_TENANT_ID', ...HOMESERVER_KEYS] as const)
			.filter((key) => env[key] !== undefined)
			.forEach((key) => {
				fail(key, 'Both this and MICROSOFT_APP_TENANT_ID: set one');
			});
		return;
	}
	if (env.HOME_TENANT_ID === undefined) {
		fail('HOME_TENANT_ID', 'Neither this nor MICROSOFT_APP_TENANT_ID: set one');
	}
	HOMESERVER_KEYS.filter((key) => env[key] === undefined).forEach((key) => {
		fail(key, 'Missing');
	});
}

// An organization's homeserver, which vouches for the OpenID tokens of its users.
export interface Homeserver {
	readonly url: string;
	// The server name in its users' ids.
	readonly name: string;
}

// A home tenant that the service serves, with its organization's homeserver.
export interface HomeTenant {
	readonly id: string;
	readonly homeserver: Homeserver;
	// The Teams app's id in this tenant's own org catalog; null where the settings' id names it.
	readonly catalogAppId: string | null;
}

// What a deep link to the Twake Chat tab names: the app id the Teams admin center gives the Teams
// app in the org catalog, not the manifest's (spec #188), and the tab's entity id in the manifest.
export interface TeamsAppTab {
	readonly catalogAppId: string;
	readonly entityId: string;
}

// Its `microsoft` client is the Teams app's Microsoft Entra app, a confidential client of each home
// tenant.
export interface NotificationServiceConfig extends ServiceSettings {
	// The tenant that registers the Teams app's Microsoft Entra app.
	readonly appTenantId: string;
	// The home tenant that the settings name, the service's only one; null when its tenant registry is
	// the database's.
	readonly homeTenant: HomeTenant | null;
	// The day the app's client secret ends, from its first moment in UTC; null when the settings do not
	// tell it.
	readonly clientSecretEndsAt: Date | null;
	readonly tab: TeamsAppTab;
	// The Twake Chat web client's origin, the only one that the routes of its pages answer.
	readonly twakeChatOrigin: string;
	// Where a homeserver calls the service's push gateway, which each pusher names.
	readonly pushGatewayUrl: string;
	// How long after its push an activity notification that has an outcome is kept.
	readonly activityNotificationRetentionMs: number;
	// How long after its push an activity notification may still go: past that, it is dropped.
	readonly activityNotificationMaxAgeMs: number;
	// How long a pairing stays without a push.
	readonly pairingMaxIdleMs: number;
	// The port of the simulator's control surface, when the simulator plays Microsoft.
	readonly simulatorPort: number;
}

export function loadNotificationServiceConfig(
	env: NodeJS.ProcessEnv
): SettingsResult<NotificationServiceConfig> {
	const parsed = notificationServiceSchema.safeParse(env);
	const registry = tenantRegistrySchema.safeParse(env);
	if (!parsed.success || !registry.success) {
		return { ok: false, invalid: listFailedParses(env, [parsed, registry]) };
	}
	const values = parsed.data;
	return {
		ok: true,
		value: {
			...toServiceSettings(values),
			...toTenants(registry.data),
			clientSecretEndsAt: values.MICROSOFT_CLIENT_SECRET_ENDS_ON ?? null,
			tab: { catalogAppId: values.TEAMS_APP_CATALOG_ID, entityId: values.TEAMS_TAB_ENTITY_ID },
			twakeChatOrigin: new URL(values.TWAKE_CHAT_URL).origin,
			pushGatewayUrl: values.PUSH_GATEWAY_URL,
			activityNotificationRetentionMs: values.ACTIVITY_NOTIFICATION_RETENTION_SECONDS * 1_000,
			activityNotificationMaxAgeMs: values.ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS * 1_000,
			pairingMaxIdleMs: values.PAIRING_MAX_IDLE_SECONDS * 1_000,
			simulatorPort: values.SIMULATOR_PORT
		}
	};
}

// The one home tenant that the settings name registers its own app.
function toTenants(
	values: TenantRegistryValues
): Pick<NotificationServiceConfig, 'appTenantId' | 'homeTenant'> {
	const { HOME_TENANT_ID: id, HOMESERVER_URL: url, HOMESERVER_NAME: name } = values;
	if (id !== undefined && url !== undefined && name !== undefined) {
		return { appTenantId: id, homeTenant: { id, homeserver: { url, name }, catalogAppId: null } };
	}
	if (values.MICROSOFT_APP_TENANT_ID === undefined) {
		throw new Error('The settings name neither a home tenant nor the tenant of the app');
	}
	return { appTenantId: values.MICROSOFT_APP_TENANT_ID, homeTenant: null };
}

// What the commands on the tenant registry need of the service's settings: its database, and no
// home tenant named, since the service then reads no registry from the database.
const tenantCommandsSchema = z.object({
	DATABASE_URL: setting(postgresUrl),
	HOME_TENANT_ID: setting(
		z.undefined({ error: 'Names the only home tenant: the database has no tenant registry' })
	)
});

export function loadTenantCommandSettings(
	env: NodeJS.ProcessEnv
): SettingsResult<{ readonly databaseUrl: string }> {
	const parsed = tenantCommandsSchema.safeParse(env);
	return parsed.success
		? { ok: true, value: { databaseUrl: parsed.data.DATABASE_URL } }
		: { ok: false, invalid: listInvalidSettings(env, parsed.error) };
}

// Teams accesses a tab's pages over HTTPS (Microsoft's page apps-package, updated 2026-06-30, read
// 2026-12-17); the publisher's pages that the manifest links to take HTTPS too. It aborts, as httpUrl
// does.
const httpsUrl = z.url({ protocol: /^https$/, error: 'Not an https URL', abort: true });

// Whose Teams app the package holds: a home tenant's own, which its tenant admin uploads to the org
// catalog, or the Teams Store's, which LINAGORA submits to Microsoft for every tenant (#499).
const TEAMS_APP_PACKAGES = ['home-tenant', 'teams-store'] as const;

// The Teams app package is written from these, apart from the notification service's other settings
// (#198). It takes their names for the Microsoft Entra app, the Twake Chat web client and the tab's
// entity id.
const teamsAppPackageSchema = z
	.object({
		TEAMS_APP_PACKAGE: setting(
			z.enum(TEAMS_APP_PACKAGES, 'Neither home-tenant nor teams-store').default('home-tenant')
		),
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

// The Teams Store's package takes these besides. A home tenant's own reads neither.
const teamsStorePagesSchema = z.object({
	TEAMS_APP_SUPPORT_URL: setting(httpsUrl),
	TEAMS_APP_ADMIN_GUIDE_URL: setting(httpsUrl)
});

export interface TeamsStorePages {
	// Where anyone reaches LINAGORA, without a sign-in.
	readonly supportUrl: string;
	// The steps that a tenant admin takes before they allow the Teams app.
	readonly adminGuideUrl: string;
}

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
	// Null in a home tenant's own package.
	readonly storePages: TeamsStorePages | null;
}

export function loadTeamsAppPackageSettings(
	env: NodeJS.ProcessEnv
): SettingsResult<TeamsAppPackageSettings> {
	const parsed = teamsAppPackageSchema.safeParse(env);
	const parsedPages =
		env['TEAMS_APP_PACKAGE'] === 'teams-store' ? teamsStorePagesSchema.safeParse(env) : null;
	if (!parsed.success || parsedPages?.success === false) {
		return {
			ok: false,
			invalid: listFailedParses(env, parsedPages === null ? [parsed] : [parsed, parsedPages])
		};
	}
	const values = parsed.data;
	const pages = parsedPages?.data ?? null;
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
			termsOfUseUrl: values.TEAMS_APP_TERMS_URL,
			storePages:
				pages === null
					? null
					: {
							supportUrl: pages.TEAMS_APP_SUPPORT_URL,
							adminGuideUrl: pages.TEAMS_APP_ADMIN_GUIDE_URL
						}
		}
	};
}
