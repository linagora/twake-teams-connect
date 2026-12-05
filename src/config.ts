import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

// An empty variable, as `.env.example` leaves them, means the setting is not set.
function setting<T extends z.ZodType>(schema: T): z.ZodPreprocess<T> {
	return z.preprocess((value) => (value === '' ? undefined : value), schema);
}

const httpUrl = z.url({ protocol: /^https?$/, error: 'Not an http(s) URL' });
const token = z.string().min(32, 'Shorter than 32 characters');
const localpart = z.string().regex(/^[a-z0-9._=\-/]+$/, 'Not a Matrix localpart');
const port = z.coerce.number().int().min(1).max(65535);

const registrationShape = {
	HOMESERVER_NAME: setting(z.string()),
	APPSERVICE_ID: setting(z.string()),
	APPSERVICE_URL: setting(httpUrl),
	APPSERVICE_AS_TOKEN: setting(token),
	APPSERVICE_HS_TOKEN: setting(token),
	BOT_LOCALPART: setting(localpart.default('teamsbot')),
	GHOST_LOCALPART_PREFIX: setting(localpart.default('teams_'))
};

const sentryShape = {
	SENTRY_DSN: setting(z.url().optional()),
	SENTRY_ENVIRONMENT: setting(z.string().optional()),
	SENTRY_RELEASE: setting(z.string().optional())
};

const bridgeSchema = z
	.object({
		...registrationShape,
		...sentryShape,
		DATABASE_URL: setting(z.url({ protocol: /^postgres(ql)?$/, error: 'Not a postgres URL' })),
		HOMESERVER_URL: setting(httpUrl),
		HTTP_HOST: setting(z.string().default('0.0.0.0')),
		HTTP_PORT: setting(port.default(8080)),
		METRICS_PORT: setting(port.default(9464)),
		LOG_LEVEL: setting(z.enum(LOG_LEVELS).default('info')),
		SHUTDOWN_DEADLINE_MS: setting(z.coerce.number().int().positive().default(10_000))
	})
	.refine((env) => env.HTTP_PORT !== env.METRICS_PORT, {
		path: ['METRICS_PORT'],
		error: 'Same as HTTP_PORT'
	});

export interface RegistrationSettings {
	readonly homeserverName: string;
	readonly appserviceId: string;
	readonly appserviceUrl: string;
	readonly asToken: string;
	readonly hsToken: string;
	readonly botLocalpart: string;
	readonly ghostLocalpartPrefix: string;
}

export interface SentrySettings {
	readonly dsn: string;
	readonly environment: string | null;
	readonly release: string | null;
}

export interface Config extends RegistrationSettings {
	readonly databaseUrl: string;
	readonly homeserverUrl: string;
	readonly httpHost: string;
	readonly httpPort: number;
	readonly metricsPort: number;
	readonly logLevel: LogLevel;
	readonly shutdownDeadlineMs: number;
	readonly sentry: SentrySettings | null;
}

// A problem names the variable and what is wrong with it, never its value: some are secrets.
export interface InvalidSetting {
	readonly key: string;
	readonly problem: string;
}

export type SettingsResult<T extends RegistrationSettings> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly invalid: readonly InvalidSetting[] };

export function loadConfig(env: NodeJS.ProcessEnv): SettingsResult<Config> {
	const parsed = bridgeSchema.safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
	const values = parsed.data;
	return {
		ok: true,
		value: {
			...toRegistrationSettings(values),
			databaseUrl: values.DATABASE_URL,
			homeserverUrl: values.HOMESERVER_URL,
			httpHost: values.HTTP_HOST,
			httpPort: values.HTTP_PORT,
			metricsPort: values.METRICS_PORT,
			logLevel: values.LOG_LEVEL,
			shutdownDeadlineMs: values.SHUTDOWN_DEADLINE_MS,
			sentry: toSentrySettings(values)
		}
	};
}

export function loadRegistrationSettings(
	env: NodeJS.ProcessEnv
): SettingsResult<RegistrationSettings> {
	const parsed = z.object(registrationShape).safeParse(env);
	if (!parsed.success) return { ok: false, invalid: listInvalidSettings(env, parsed.error) };
	return { ok: true, value: toRegistrationSettings(parsed.data) };
}

// Sentry starts before the rest of the configuration is read; an invalid value leaves it off, and
// the bridge then stops on the full list of invalid settings.
export function loadSentrySettings(env: NodeJS.ProcessEnv): SentrySettings | null {
	const parsed = z.object(sentryShape).safeParse(env);
	return parsed.success ? toSentrySettings(parsed.data) : null;
}

type RegistrationValues = z.infer<z.ZodObject<typeof registrationShape>>;
type SentryValues = z.infer<z.ZodObject<typeof sentryShape>>;

function toRegistrationSettings(values: RegistrationValues): RegistrationSettings {
	return {
		homeserverName: values.HOMESERVER_NAME,
		appserviceId: values.APPSERVICE_ID,
		appserviceUrl: values.APPSERVICE_URL,
		asToken: values.APPSERVICE_AS_TOKEN,
		hsToken: values.APPSERVICE_HS_TOKEN,
		botLocalpart: values.BOT_LOCALPART,
		ghostLocalpartPrefix: values.GHOST_LOCALPART_PREFIX
	};
}

function toSentrySettings(values: SentryValues): SentrySettings | null {
	if (values.SENTRY_DSN === undefined) return null;
	return {
		dsn: values.SENTRY_DSN,
		environment: values.SENTRY_ENVIRONMENT ?? null,
		release: values.SENTRY_RELEASE ?? null
	};
}

function listInvalidSettings(env: NodeJS.ProcessEnv, error: z.ZodError): InvalidSetting[] {
	return error.issues.map((issue) => {
		const key = String(issue.path[0]);
		const value = env[key];
		return { key, problem: value === undefined || value === '' ? 'Missing' : issue.message };
	});
}
