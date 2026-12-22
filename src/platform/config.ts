import { z } from 'zod';

import {
	encryptionKey,
	httpUrl,
	isSecureOrLocal,
	jsonSetting,
	listInvalidSettings,
	loadConfidentialClient,
	LOG_LEVELS,
	port,
	postgresUrl,
	secretToken,
	setting,
	type ConfidentialClient,
	type InvalidSetting,
	type LogLevel,
	type SettingsResult
} from '../config.js';
import { LANGUAGES } from '../i18n/languages.js';
import { AUTHORITY_URL, GRAPH_URL } from '../product/graph/client.js';
import type { PortRange } from './bridges/ports.js';
import { fillPattern, findUnknownPlaceholder } from './organizations/patterns.js';

// A Kubernetes object's name, as the organizations' namespace and their Secrets take them.
export const kubernetesName = z
	.string()
	.regex(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, 'Not a Kubernetes name')
	.max(63);

// An organization's id names its values Secret, `twake-chat-values-<orgId>`, which Kubernetes
// keeps under 64 characters.
export const organizationId = kubernetesName.max(40);

// The name of an organization's homeserver, as its users' Matrix ids carry it.
export const serverName = z
	.string()
	.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i, 'Not a server name')
	.max(255);

// The language of a bridge, one of the seven. Its message is the platform's own, as the other
// values' are, so that no sample of the docs holds the wording of the validation library.
export const bridgeLanguage = z.enum(LANGUAGES, { error: `Not one of ${LANGUAGES.join(', ')}` });

// The command that runs a bridge, the image's own by default, from the platform's working directory.
const DEFAULT_BRIDGE_COMMAND = ['node', '--import', './dist/instrument.js', 'dist/main.js'];

// The prefix of the platform's settings that every bridge gets as they are, without it. None of
// the platform's own settings starts with it.
const BRIDGE_PREFIX = 'BRIDGE_';

// The names of the console's two clients in Twake's SSO (docs/decisions.md, 2026-12-20): a public
// client, whose id is the audience of the access tokens it gets, and a confidential client, which
// checks them.
const DEFAULT_CONSOLE_CLIENT_ID = 'teams-connect-console';
const DEFAULT_PLATFORM_CLIENT_ID = 'teams-connect-platform';

// The platform sends its confidential client's credentials as Basic gives them, joined by a colon
// and not percent-encoded, which LemonLDAP reads on every version: a colon in either would split
// them elsewhere, and a percent sign would be read as an escape by the versions that decode.
const rawBasicCredential = z
	.string()
	.min(1)
	.regex(/^[^%:]+$/, 'Holds a percent sign or a colon');

// The platform's id on ldap-rest, Twake Workplace's directory API, which the deployment repository
// declares beside the other services' credentials (docs/decisions.md, 2026-12-20).
const DEFAULT_LDAP_REST_SERVICE_ID = 'twake-teams-connect-platform';

// How long the platform keeps what the directory tells it of who administers an organization: a
// person whom the directory stops listing keeps the console for that long at most, and the console
// is the platform admin's own tool, so that no setting makes it longer than a few minutes.
const DEFAULT_LDAP_REST_CACHE_SECONDS = 180;
const MAX_LDAP_REST_CACHE_SECONDS = 300;

function isOrigin(text: string): boolean {
	const url = new URL(text);
	return (
		url.pathname === '/' &&
		url.search === '' &&
		url.hash === '' &&
		url.username === '' &&
		url.password === ''
	);
}

// ldap-rest's address is an origin, with no path, query or credential: the platform signs each
// request's path from `/api/v1` on, where the server checks the whole path it receives, so that a
// path in the address would have every request refused.
const ldapRestUrl = httpUrl.refine(isOrigin, { error: 'Holds more than an origin' });

// ldap-rest reads its services from `service id:secret:name`, splitting on every colon, and its
// signature header, `HMAC-SHA256 service id:timestamp:signature`, the same way: a colon or a space
// in the id or the secret makes the credential one the server reads as another, or not at all.
const hmacCredentialPart = z
	.string()
	.min(1)
	.regex(/^[^:\s]+$/, 'Holds a colon or a space');

// Twake's SSO is reached over HTTPS, except on the machine itself, for the stacks that run a fake
// of it: the browser's sign-in only takes a plain HTTP issuer on a localhost name (twake-oidc 1.4.2).
const ssoIssuer = httpUrl.refine((url) => isSecureOrLocal(new URL(url)), {
	error: 'Not HTTPS, nor on localhost'
});

// An address that follows an organization, with `{organization}` and `{domain}` where they go: once
// they are filled in, it is an http(s) URL, as the bridge takes its homeserver and Twake Chat.
const organizationUrlPattern = z.string().superRefine((pattern, context) => {
	const unknown = findUnknownPlaceholder(pattern);
	if (unknown !== null) {
		context.addIssue({
			code: 'custom',
			message: `Names {${unknown}}, which is none of {organization} and {domain}`
		});
		return;
	}
	const sample = fillPattern(pattern, { organization: 'organization', domain: 'example.test' });
	if (!httpUrl.safeParse(sample).success) {
		context.addIssue({ code: 'custom', message: 'Not an http(s) URL once filled in' });
	}
});

// Email addresses, compared in lowercase as the SSO exports them, in a comma-separated list.
const addressList = z
	.string()
	.transform((text) =>
		text
			.split(',')
			.map((address) => address.trim())
			.filter((address) => address !== '')
	)
	.pipe(z.array(z.email('Not an email address').transform((address) => address.toLowerCase())));

// The platform reads none of a bridge's settings: it gives each bridge its own, and passes on to
// every bridge those of its own environment that start with BRIDGE_.
const platformSchema = z
	.object({
		DATABASE_URL: setting(postgresUrl),
		HTTP_HOST: setting(z.string().default('0.0.0.0')),
		// The public listener, which browsers and Graph reach: the bridges' public paths and the
		// sign-in callback, under PLATFORM_PUBLIC_URL.
		PUBLIC_PORT: setting(port.default(8080)),
		// The internal listener: the admin API, and each organization's homeserver transactions.
		INTERNAL_PORT: setting(port.default(8081)),
		LOG_LEVEL: setting(z.enum(LOG_LEVELS).default('info')),
		SHUTDOWN_DEADLINE_MS: setting(z.coerce.number().int().positive().default(30_000)),
		PLATFORM_ADMIN_TOKEN: setting(secretToken),
		// The tokens of the Twake dashboard and Twake Pro, which each read the platform under a prefix
		// of the internal listener (ADR 0012): an application is served only when its token is set.
		PLATFORM_DASHBOARD_TOKEN: setting(secretToken.optional()),
		PLATFORM_TWAKE_PRO_TOKEN: setting(secretToken.optional()),
		// Seals each bridge's tokens and keys in the platform's database.
		PLATFORM_SECRET_KEY: setting(encryptionKey),
		// Where browsers and Graph reach the platform: each bridge's public address is under it.
		PLATFORM_PUBLIC_URL: setting(httpUrl),
		// Where the organizations' homeservers reach the internal listener, inside the cluster.
		PLATFORM_INTERNAL_URL: setting(httpUrl),
		PLATFORM_BRIDGE_COMMAND: setting(jsonSetting(z.array(z.string().min(1)).min(1)).optional()),
		PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS: setting(z.coerce.number().int().min(1).default(600)),
		// The range of the bridges' ports, three for each process, below the ports Linux gives
		// outgoing connections by default, net.ipv4.ip_local_port_range's 32768 to 60999, so that
		// none takes a bridge's port (#272).
		PLATFORM_BRIDGE_PORTS_FROM: setting(port.default(30_000)),
		PLATFORM_BRIDGE_PORTS_TO: setting(port.default(32_767)),
		// How long a forced update of an organization may take, from its request to the end of the
		// control plane's check of it, which waits up to ten minutes for the organization's releases.
		PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS: setting(
			z.coerce.number().int().min(1).default(1_200)
		),
		// How often the platform copies each running bridge's link periods, which the statements read.
		PLATFORM_LINK_PERIODS_COPY_SECONDS: setting(z.coerce.number().int().min(1).default(3_600)),
		// How long a connection URL serves unless it was used or revoked: seven days, since a tenant
		// admin may need that long to be found and to find a moment to consent.
		PLATFORM_CONNECTION_URL_LIFETIME_SECONDS: setting(
			z.coerce.number().int().min(1).default(604_800)
		),
		// The Postgres role that creates each bridge's database and role.
		PLATFORM_DATABASE_ADMIN_URL: setting(postgresUrl),
		// The namespace of the organizations' Synapses, where their registrations go.
		ORGANIZATIONS_NAMESPACE: setting(kubernetesName),
		KUBERNETES_API_URL: setting(httpUrl.default('https://kubernetes.default.svc')),
		KUBERNETES_TOKEN_FILE: setting(
			z.string().min(1).default('/var/run/secrets/kubernetes.io/serviceaccount/token')
		),
		KUBERNETES_CA_FILE: setting(
			z.string().min(1).default('/var/run/secrets/kubernetes.io/serviceaccount/ca.crt')
		),
		// Twake Workplace's chat control plane: its deployments' API, as `.../api/v1/deployments`.
		CONTROL_PLANE_URL: setting(httpUrl),
		CONTROL_PLANE_OPS_TOKEN: setting(z.string().min(1, 'Empty')),
		// Who the platform's calls to the control plane name as acting, an email address.
		CONTROL_PLANE_ACTOR: setting(z.email('Not an email address')),
		// Where Microsoft's sign-in and Graph are, for the tenant connections the platform makes
		// itself, with the platform's app registration: its public addresses by default, and a
		// national cloud's or the simulator's where one plays them.
		MICROSOFT_AUTHORITY_URL: setting(httpUrl.default(AUTHORITY_URL)),
		MICROSOFT_GRAPH_URL: setting(httpUrl.default(GRAPH_URL)),
		// The console's sign-in, through Twake's SSO (docs/deploy.md): the issuer, the console's
		// public client, which signs the people in from their browsers, and the platform's
		// confidential client, which checks each access token. The console is off until the issuer is
		// set; the names of the two clients are those the SSO's team registered.
		SSO_ISSUER: setting(ssoIssuer.optional()),
		SSO_CONSOLE_CLIENT_ID: setting(z.string().min(1).default(DEFAULT_CONSOLE_CLIENT_ID)),
		SSO_PLATFORM_CLIENT_ID: setting(rawBasicCredential.default(DEFAULT_PLATFORM_CLIENT_ID)),
		SSO_PLATFORM_CLIENT_SECRET: setting(rawBasicCredential.optional()),
		// The email addresses of the platform admins, who see every organization in the console.
		PLATFORM_ADMINS: setting(addressList.default([])),
		// The built console, which the image carries at ./console from the platform's working directory.
		CONSOLE_DIR: setting(z.string().min(1).default('console')),
		// Where an organization's homeserver is in the cluster and where its Twake Chat is, which the
		// platform proposes when a platform admin creates the organization's bridge. They differ from
		// one environment to the next, and a value that a pattern misses is the platform admin's to
		// correct. Left unset, the platform proposes nothing for it.
		ORGANIZATIONS_HOMESERVER_URL_PATTERN: setting(organizationUrlPattern.optional()),
		ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: setting(organizationUrlPattern.optional()),
		// Twake Workplace's directory API, ldap-rest, which tells the platform who administers each
		// organization, with the platform's own HMAC credential, and how long the platform keeps what it
		// says. Without it, only the platform admins sign in to the console.
		LDAP_REST_URL: setting(ldapRestUrl.optional()),
		LDAP_REST_SERVICE_ID: setting(hmacCredentialPart.default(DEFAULT_LDAP_REST_SERVICE_ID)),
		LDAP_REST_HMAC_SECRET: setting(hmacCredentialPart.optional()),
		LDAP_REST_CACHE_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.max(MAX_LDAP_REST_CACHE_SECONDS)
				.default(DEFAULT_LDAP_REST_CACHE_SECONDS)
		)
	})
	.refine((env) => env.LDAP_REST_URL === undefined || env.LDAP_REST_HMAC_SECRET !== undefined, {
		path: ['LDAP_REST_HMAC_SECRET'],
		error: 'Required with LDAP_REST_URL'
	})
	.refine((env) => env.LDAP_REST_HMAC_SECRET === undefined || env.LDAP_REST_URL !== undefined, {
		path: ['LDAP_REST_URL'],
		error: 'Required with LDAP_REST_HMAC_SECRET'
	})
	.refine((env) => env.SSO_ISSUER === undefined || env.SSO_PLATFORM_CLIENT_SECRET !== undefined, {
		path: ['SSO_PLATFORM_CLIENT_SECRET'],
		error: 'Required with SSO_ISSUER'
	})
	.refine((env) => env.SSO_PLATFORM_CLIENT_SECRET === undefined || env.SSO_ISSUER !== undefined, {
		path: ['SSO_ISSUER'],
		error: 'Required with SSO_PLATFORM_CLIENT_SECRET'
	})
	// A token that two callers share could not be replaced or cut for one of them alone.
	.refine((env) => env.PLATFORM_DASHBOARD_TOKEN !== env.PLATFORM_ADMIN_TOKEN, {
		path: ['PLATFORM_DASHBOARD_TOKEN'],
		error: 'Same as PLATFORM_ADMIN_TOKEN'
	})
	.refine((env) => env.PLATFORM_TWAKE_PRO_TOKEN !== env.PLATFORM_ADMIN_TOKEN, {
		path: ['PLATFORM_TWAKE_PRO_TOKEN'],
		error: 'Same as PLATFORM_ADMIN_TOKEN'
	})
	.refine(
		(env) =>
			env.PLATFORM_TWAKE_PRO_TOKEN === undefined ||
			env.PLATFORM_TWAKE_PRO_TOKEN !== env.PLATFORM_DASHBOARD_TOKEN,
		{ path: ['PLATFORM_TWAKE_PRO_TOKEN'], error: 'Same as PLATFORM_DASHBOARD_TOKEN' }
	)
	.refine((env) => env.PUBLIC_PORT !== env.INTERNAL_PORT, {
		path: ['PUBLIC_PORT'],
		error: 'Same as INTERNAL_PORT'
	})
	.refine((env) => env.PLATFORM_BRIDGE_PORTS_TO - env.PLATFORM_BRIDGE_PORTS_FROM >= 2, {
		path: ['PLATFORM_BRIDGE_PORTS_TO'],
		error: 'Fewer than three ports from PLATFORM_BRIDGE_PORTS_FROM'
	})
	.refine(
		(env) =>
			[env.PUBLIC_PORT, env.INTERNAL_PORT].every(
				(own) => own < env.PLATFORM_BRIDGE_PORTS_FROM || own > env.PLATFORM_BRIDGE_PORTS_TO
			),
		{ path: ['PLATFORM_BRIDGE_PORTS_FROM'], error: 'Holds PUBLIC_PORT or INTERNAL_PORT' }
	);

export interface Kubernetes {
	readonly apiUrl: string;
	readonly tokenFile: string;
	readonly caFile: string;
	readonly namespace: string;
}

export interface ControlPlane {
	readonly url: string;
	readonly opsToken: string;
	readonly actor: string;
}

// The platform's app registration, which every bridge signs in with, and where Microsoft is.
export interface PlatformMicrosoft {
	readonly client: ConfidentialClient;
	readonly authorityUrl: string;
	readonly graphUrl: string;
}

// The patterns of the addresses that follow an organization, null while an environment names none.
export interface OrganizationPatterns {
	readonly homeserverUrl: string | null;
	readonly twakeChatUrl: string | null;
}

// Twake Workplace's directory API, which the platform signs its requests to with its own credential.
export interface LdapRestConfig {
	// Without a trailing slash.
	readonly url: string;
	readonly serviceId: string;
	readonly secret: string;
	// How long what it tells is kept.
	readonly cacheMs: number;
}

// The tokens of the applications that read the platform on its internal listener, each null while
// unset: an application with no token is not served.
export interface ApplicationTokens {
	readonly dashboardToken: string | null;
	readonly twakeProToken: string | null;
}

// What the console needs to sign people in and to tell their roles. The directory and the
// organizations' patterns are not here: the platform reads them whether the console runs or not.
export interface ConsoleConfig {
	// Twake's SSO, as its discovery document names itself.
	readonly issuer: string;
	// The public client the console signs in with: the audience of every access token it takes.
	readonly consoleClientId: string;
	// The confidential client the platform checks the access tokens with.
	readonly platformClientId: string;
	readonly platformClientSecret: string;
	// In lowercase.
	readonly platformAdmins: readonly string[];
	// The built console, read once as the platform starts.
	readonly directory: string;
}

export interface PlatformConfig {
	readonly databaseUrl: string;
	readonly httpHost: string;
	readonly publicPort: number;
	readonly internalPort: number;
	readonly logLevel: LogLevel;
	readonly shutdownDeadlineMs: number;
	readonly adminToken: string;
	readonly applications: ApplicationTokens;
	readonly secretKey: Buffer;
	readonly publicUrl: string;
	readonly internalUrl: string;
	readonly bridgeCommand: readonly string[];
	readonly bridgeReadyTimeoutMs: number;
	readonly bridgePorts: PortRange;
	readonly controlPlaneUpdateTimeoutMs: number;
	readonly linkPeriodsCopyMs: number;
	readonly connectionUrlLifetimeMs: number;
	readonly databaseAdminUrl: string;
	readonly kubernetes: Kubernetes;
	readonly controlPlane: ControlPlane;
	readonly microsoft: PlatformMicrosoft;
	// The patterns that the addresses proposed for an organization's bridge are made from.
	readonly organizationPatterns: OrganizationPatterns;
	// Twake Workplace's directory, which tells who administers each organization: null until
	// LDAP_REST_URL is set, and nobody is an organization admin then.
	readonly ldapRest: LdapRestConfig | null;
	// Null while the console is off, which is while SSO_ISSUER is unset.
	readonly console: ConsoleConfig | null;
	// The settings every bridge gets as they are, from the platform's BRIDGE_ variables.
	readonly bridgeSettings: Readonly<Record<string, string>>;
}

export function loadPlatformConfig(env: NodeJS.ProcessEnv): SettingsResult<PlatformConfig> {
	const parsed = platformSchema.safeParse(env);
	// The app registration is the bridges' own settings, which the platform reads for its tenant
	// connections: its problems name the variables the platform has.
	const bridgeSettings = passBridgeSettings(env);
	const client = loadConfidentialClient(bridgeSettings);
	if (!parsed.success || !client.ok) {
		return {
			ok: false,
			invalid: [
				...(parsed.success ? [] : listInvalidSettings(env, parsed.error)),
				...(client.ok ? [] : client.invalid.map(prefixInvalidSetting))
			]
		};
	}
	const values = parsed.data;
	return {
		ok: true,
		value: {
			databaseUrl: values.DATABASE_URL,
			httpHost: values.HTTP_HOST,
			publicPort: values.PUBLIC_PORT,
			internalPort: values.INTERNAL_PORT,
			logLevel: values.LOG_LEVEL,
			shutdownDeadlineMs: values.SHUTDOWN_DEADLINE_MS,
			adminToken: values.PLATFORM_ADMIN_TOKEN,
			applications: {
				dashboardToken: values.PLATFORM_DASHBOARD_TOKEN ?? null,
				twakeProToken: values.PLATFORM_TWAKE_PRO_TOKEN ?? null
			},
			secretKey: values.PLATFORM_SECRET_KEY,
			publicUrl: values.PLATFORM_PUBLIC_URL,
			internalUrl: values.PLATFORM_INTERNAL_URL,
			bridgeCommand: values.PLATFORM_BRIDGE_COMMAND ?? DEFAULT_BRIDGE_COMMAND,
			bridgeReadyTimeoutMs: values.PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS * 1_000,
			bridgePorts: { from: values.PLATFORM_BRIDGE_PORTS_FROM, to: values.PLATFORM_BRIDGE_PORTS_TO },
			controlPlaneUpdateTimeoutMs: values.PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS * 1_000,
			linkPeriodsCopyMs: values.PLATFORM_LINK_PERIODS_COPY_SECONDS * 1_000,
			connectionUrlLifetimeMs: values.PLATFORM_CONNECTION_URL_LIFETIME_SECONDS * 1_000,
			databaseAdminUrl: values.PLATFORM_DATABASE_ADMIN_URL,
			kubernetes: {
				apiUrl: values.KUBERNETES_API_URL,
				tokenFile: values.KUBERNETES_TOKEN_FILE,
				caFile: values.KUBERNETES_CA_FILE,
				namespace: values.ORGANIZATIONS_NAMESPACE
			},
			controlPlane: {
				url: values.CONTROL_PLANE_URL,
				opsToken: values.CONTROL_PLANE_OPS_TOKEN,
				actor: values.CONTROL_PLANE_ACTOR
			},
			microsoft: {
				client: client.value,
				authorityUrl: values.MICROSOFT_AUTHORITY_URL.replace(/\/+$/, ''),
				graphUrl: values.MICROSOFT_GRAPH_URL.replace(/\/+$/, '')
			},
			organizationPatterns: {
				homeserverUrl: values.ORGANIZATIONS_HOMESERVER_URL_PATTERN ?? null,
				twakeChatUrl: values.ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN ?? null
			},
			ldapRest:
				values.LDAP_REST_URL === undefined || values.LDAP_REST_HMAC_SECRET === undefined
					? null
					: {
							url: values.LDAP_REST_URL.replace(/\/+$/, ''),
							serviceId: values.LDAP_REST_SERVICE_ID,
							secret: values.LDAP_REST_HMAC_SECRET,
							cacheMs: values.LDAP_REST_CACHE_SECONDS * 1_000
						},
			console:
				values.SSO_ISSUER === undefined || values.SSO_PLATFORM_CLIENT_SECRET === undefined
					? null
					: {
							issuer: values.SSO_ISSUER,
							consoleClientId: values.SSO_CONSOLE_CLIENT_ID,
							platformClientId: values.SSO_PLATFORM_CLIENT_ID,
							platformClientSecret: values.SSO_PLATFORM_CLIENT_SECRET,
							platformAdmins: values.PLATFORM_ADMINS,
							directory: values.CONSOLE_DIR
						},
			bridgeSettings
		}
	};
}

// A problem of a bridge's setting, which the platform reads, under the platform's variable.
function prefixInvalidSetting({ key, problem }: InvalidSetting): InvalidSetting {
	return { key: `${BRIDGE_PREFIX}${key}`, problem };
}

// The platform's BRIDGE_ variables without their prefix, BRIDGE_TEAMS_ADAPTER as TEAMS_ADAPTER.
function passBridgeSettings(env: NodeJS.ProcessEnv): Record<string, string> {
	const settings: Record<string, string> = {};
	for (const [name, value] of Object.entries(env)) {
		if (!name.startsWith(BRIDGE_PREFIX) || value === undefined || value === '') continue;
		settings[name.slice(BRIDGE_PREFIX.length)] = value;
	}
	return settings;
}
