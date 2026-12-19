import { z } from 'zod';

import {
	encryptionKey,
	httpUrl,
	jsonSetting,
	listInvalidSettings,
	LOG_LEVELS,
	port,
	postgresUrl,
	secretToken,
	setting,
	type LogLevel,
	type SettingsResult
} from '../config.js';
import type { PortRange } from './bridges/ports.js';

// A Kubernetes object's name, as the organizations' namespace and their Secrets take them.
export const kubernetesName = z
	.string()
	.regex(/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/, 'Not a Kubernetes name')
	.max(63);

// The command that runs a bridge, the image's own by default, from the platform's working directory.
const DEFAULT_BRIDGE_COMMAND = ['node', '--import', './dist/instrument.js', 'dist/main.js'];

// The prefix of the platform's settings that every bridge gets as they are, without it. None of
// the platform's own settings starts with it.
const BRIDGE_PREFIX = 'BRIDGE_';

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
		CONTROL_PLANE_ACTOR: setting(z.email('Not an email address'))
	})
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

export interface PlatformConfig {
	readonly databaseUrl: string;
	readonly httpHost: string;
	readonly publicPort: number;
	readonly internalPort: number;
	readonly logLevel: LogLevel;
	readonly shutdownDeadlineMs: number;
	readonly adminToken: string;
	readonly secretKey: Buffer;
	readonly publicUrl: string;
	readonly internalUrl: string;
	readonly bridgeCommand: readonly string[];
	readonly bridgeReadyTimeoutMs: number;
	readonly bridgePorts: PortRange;
	readonly controlPlaneUpdateTimeoutMs: number;
	readonly linkPeriodsCopyMs: number;
	readonly databaseAdminUrl: string;
	readonly kubernetes: Kubernetes;
	readonly controlPlane: ControlPlane;
	// The settings every bridge gets as they are, from the platform's BRIDGE_ variables.
	readonly bridgeSettings: Readonly<Record<string, string>>;
}

export function loadPlatformConfig(env: NodeJS.ProcessEnv): SettingsResult<PlatformConfig> {
	const parsed = platformSchema.safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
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
			secretKey: values.PLATFORM_SECRET_KEY,
			publicUrl: values.PLATFORM_PUBLIC_URL,
			internalUrl: values.PLATFORM_INTERNAL_URL,
			bridgeCommand: values.PLATFORM_BRIDGE_COMMAND ?? DEFAULT_BRIDGE_COMMAND,
			bridgeReadyTimeoutMs: values.PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS * 1_000,
			bridgePorts: { from: values.PLATFORM_BRIDGE_PORTS_FROM, to: values.PLATFORM_BRIDGE_PORTS_TO },
			controlPlaneUpdateTimeoutMs: values.PLATFORM_CONTROL_PLANE_UPDATE_TIMEOUT_SECONDS * 1_000,
			linkPeriodsCopyMs: values.PLATFORM_LINK_PERIODS_COPY_SECONDS * 1_000,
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
			bridgeSettings: passBridgeSettings(env)
		}
	};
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
