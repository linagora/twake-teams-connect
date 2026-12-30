import { createPrivateKey, X509Certificate, type KeyObject } from 'node:crypto';
import { z } from 'zod';

import { DEFAULT_LANGUAGE, LANGUAGES, type Language } from './i18n/languages.js';
import type { ClientCertificate } from './product/client-assertion.js';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

// What plays Microsoft for a service: the TeamsAdapter the bridge runs on, or the notification
// service's TeamsAppAdapter. The setting has no default: a deployment that forgot it would
// otherwise serve the simulator, whose control surface mints accounts and tokens.
const TEAMS_ADAPTERS = ['simulator', 'graph'] as const;
export type TeamsAdapterKind = (typeof TEAMS_ADAPTERS)[number];

// An empty variable, as `.env.example` leaves them, means the setting is not set.
export function setting<T extends z.ZodType>(schema: T): z.ZodPreprocess<T> {
	return z.preprocess((value) => (value === '' ? undefined : value), schema);
}

// It aborts, so that a check added to it reads a URL that parses.
export const httpUrl = z.url({ protocol: /^https?$/, error: 'Not an http(s) URL', abort: true });

// An address that a credential may be shown to: HTTPS, or plain HTTP on the machine itself, for the
// stacks that run a fake of the server.
export function isSecureOrLocal(url: URL): boolean {
	return (
		url.protocol === 'https:' ||
		/(^|\.)localhost$/.test(url.hostname) ||
		url.hostname === '127.0.0.1' ||
		url.hostname === '[::1]'
	);
}

export const postgresUrl = z.url({ protocol: /^postgres(ql)?$/, error: 'Not a postgres URL' });
// A token a service checks or presents, long enough not to be guessed.
export const secretToken = z.string().min(32, 'Shorter than 32 characters');
const localpart = z.string().regex(/^[a-z0-9._=\-/]+$/, 'Not a Matrix localpart');
export const port = z.coerce.number().int().min(1).max(65535);
export const encryptionKey = z
	.string()
	.regex(/^[A-Za-z0-9+/]+={0,2}$/, 'Not base64')
	.transform((text) => Buffer.from(text, 'base64'))
	.refine((key) => key.length === 32, 'Not 32 bytes');

// A PEM, its line breaks as they are, or written \n where a setting holds one line: a PEM holds no
// backslash of its own.
function readPem(text: string): string {
	return text.replaceAll('\\n', '\n');
}

// Its problems never quote what it holds, a private key above all.
const certificateSetting = z.string().transform((text, context): X509Certificate => {
	try {
		return new X509Certificate(readPem(text));
	} catch {
		context.addIssue({ code: 'custom', message: 'Not a PEM certificate' });
		return z.NEVER;
	}
});

const privateKeySetting = z.string().transform((text, context): KeyObject => {
	try {
		return createPrivateKey(readPem(text));
	} catch {
		context.addIssue({ code: 'custom', message: 'Not a PEM private key' });
		return z.NEVER;
	}
});

// A JSON setting: its problems name where they are in the document, never what it holds.
export function jsonSetting<T extends z.ZodType>(
	schema: T
): z.ZodPipe<z.ZodPipe<z.ZodString, z.ZodTransform<unknown, string>>, T> {
	return z
		.string()
		.transform((text, context): unknown => {
			try {
				return JSON.parse(text);
			} catch {
				context.addIssue({ code: 'custom', message: 'Not JSON' });
				return z.NEVER;
			}
		})
		.pipe(schema);
}

// A Microsoft Entra tenant's id, in lowercase, as Postgres gives a uuid back: a service matches the
// configured ids with the ones its store holds.
export const tenantId = z.guid('Not a tenant id').transform((id) => id.toLowerCase());

export const emailDomain = z.string().regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i, 'Not a domain');

// The name of an organization's homeserver, as its users' Matrix ids carry it.
export const serverName = z
	.string()
	.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i, 'Not a server name')
	.max(255);

export const tenantSchema = z.object({
	id: tenantId,
	name: z.string().trim().min(1, 'No name'),
	emailDomains: z.array(emailDomain).min(1, 'No email domain')
});

export const tenantsSchema = z
	.object({ home: tenantSchema, partners: z.array(tenantSchema).default([]) })
	.superRefine(checkDistinctTenants);

// No two tenants share an id, or a name as people type it in commands.
export function checkDistinctTenants(tenants: HeldTenants, context: z.RefinementCtx): void {
	const held = listTenants(tenants);
	if (!isUnique(held.map((tenant) => tenant.id))) {
		context.addIssue({ code: 'custom', message: 'Two tenants with the same id' });
	}
	if (!isUnique(held.map((tenant) => normalizeName(tenant.name)))) {
		context.addIssue({ code: 'custom', message: 'Two tenants with the same name' });
	}
}

export const allowlistEntrySchema = z.object({
	matrixUserId: z.string().regex(/^@[^:\s]+:\S+$/, 'Not a Matrix user id'),
	email: z.email('Not an email address'),
	tenants: z.array(z.string()).min(1, 'No tenant')
});

function hasDistinctAccounts(entries: readonly { readonly matrixUserId: string }[]): boolean {
	return isUnique(entries.map((entry) => entry.matrixUserId));
}

function hasDistinctAddresses(entries: readonly { readonly email: string }[]): boolean {
	return isUnique(entries.map((entry) => entry.email.toLowerCase()));
}

// The allowlist as the platform keeps it and its APIs give it: no entry holds anything but these
// three keys, since the schema drops any other.
export const allowlistSchema = z
	.array(allowlistEntrySchema)
	.refine(hasDistinctAccounts, { error: 'Two entries for the same Matrix account' })
	.refine(hasDistinctAddresses, { error: 'Two entries with the same email address' });

// The bridge's ALLOWLIST: the same entries, each of which may also name, in `preparing`, the tenants
// of its entry that are being prepared for the person, whose account is not ready, so that the bridge
// bot gives no sign-in URL of them, which Microsoft would refuse (#386). Only the platform writes it,
// at each start of a bridge, from what its tenant setups recorded; a bridge outside the platform
// leaves it out, and its bot offers every tenant of an entry.
const bridgeAllowlistSchema = z
	.array(allowlistEntrySchema.extend({ preparing: z.array(z.string()).optional() }))
	.refine(hasDistinctAccounts, { error: 'Two entries for the same Matrix account' })
	.refine(hasDistinctAddresses, { error: 'Two entries with the same email address' });

// The tenants and the allowlist are checked together: an entry names tenants the other declares,
// and the tenants it prepares are among its own.
const directorySchema = z
	.object({
		TENANTS: setting(jsonSetting(tenantsSchema)),
		ALLOWLIST: setting(jsonSetting(bridgeAllowlistSchema))
	})
	.transform(({ TENANTS, ALLOWLIST }, context) => {
		const allowlist = ALLOWLIST.map((entry, index) => {
			const tenantIds = entry.tenants.map((name) => findDeclaredTenant(TENANTS, name)?.id);
			if (tenantIds.includes(undefined)) {
				context.addIssue({
					code: 'custom',
					path: ['ALLOWLIST', index, 'tenants'],
					message: 'Names an undeclared tenant'
				});
			}
			const preparingIds = (entry.preparing ?? []).map(
				(name) => findDeclaredTenant(TENANTS, name)?.id
			);
			if (preparingIds.includes(undefined)) {
				context.addIssue({
					code: 'custom',
					path: ['ALLOWLIST', index, 'preparing'],
					message: 'Names an undeclared tenant'
				});
			} else if (preparingIds.some((id) => !tenantIds.includes(id))) {
				context.addIssue({
					code: 'custom',
					path: ['ALLOWLIST', index, 'preparing'],
					message: 'Names a tenant that the entry does not name'
				});
			}
			return {
				matrixUserId: entry.matrixUserId,
				email: entry.email,
				tenantIds: tenantIds.filter((id) => id !== undefined),
				preparingTenantIds: [...new Set(preparingIds.filter((id) => id !== undefined))]
			};
		});
		return { tenants: { home: TENANTS.home, partners: TENANTS.partners }, allowlist };
	});

// A problem the bridge would stop at in its ALLOWLIST, and where it is in the setting.
export interface AllowlistIssue {
	readonly path: readonly PropertyKey[];
	readonly message: string;
}

// The problems the bridge would stop at in this allowlist, with tenants it takes, checked as it
// checks ALLOWLIST at its start: the platform refuses an allowlist a bridge would refuse.
export function computeAllowlistIssues(tenants: Tenants, allowlist: unknown): AllowlistIssue[] {
	const parsed = directorySchema.safeParse({
		TENANTS: JSON.stringify(tenants),
		ALLOWLIST: JSON.stringify(allowlist)
	});
	if (parsed.success) return [];
	return parsed.error.issues.flatMap(({ path: [setting, ...path], message }) =>
		setting === 'ALLOWLIST' ? [{ path, message }] : []
	);
}

// The declared tenant a name stands for, as an allowlist entry or a command names it.
export function findDeclaredTenant(tenants: HeldTenants, name: string): Tenant | null {
	return (
		listTenants(tenants).find((tenant) => normalizeName(tenant.name) === normalizeName(name)) ??
		null
	);
}

// Twake Chat as every service of the repository reaches it: the sponsor's homeserver, the server
// name in its users' ids, and its web client.
export const twakeChatShape = {
	HOMESERVER_URL: setting(httpUrl),
	HOMESERVER_NAME: setting(z.string()),
	TWAKE_CHAT_URL: setting(httpUrl)
};

const registrationShape = {
	HOMESERVER_NAME: twakeChatShape.HOMESERVER_NAME,
	APPSERVICE_ID: setting(z.string()),
	APPSERVICE_URL: setting(httpUrl),
	APPSERVICE_AS_TOKEN: setting(secretToken),
	APPSERVICE_HS_TOKEN: setting(secretToken),
	BOT_LOCALPART: setting(localpart.default('teamsbot')),
	GHOST_LOCALPART_PREFIX: setting(localpart.default('teams_'))
};

const doublePuppetShape = {
	APPSERVICE_ID: registrationShape.APPSERVICE_ID,
	BOT_LOCALPART: registrationShape.BOT_LOCALPART,
	DOUBLE_PUPPET_AS_TOKEN: setting(secretToken)
};

const sentryShape = {
	SENTRY_DSN: setting(z.url().optional()),
	SENTRY_ENVIRONMENT: setting(z.string().optional()),
	SENTRY_RELEASE: setting(z.string().optional())
};

// The settings every service of the repository reads alike: its database, its servers, its logs,
// its shutdown and its error reports, when its workers are stuck, what plays Microsoft, the app
// registration it acts as, and the simulator's port.
export const serviceShape = {
	...sentryShape,
	DATABASE_URL: setting(postgresUrl),
	HTTP_HOST: setting(z.string().default('0.0.0.0')),
	HTTP_PORT: setting(port.default(8080)),
	METRICS_PORT: setting(port.default(9464)),
	LOG_LEVEL: setting(z.enum(LOG_LEVELS).default('info')),
	SHUTDOWN_DEADLINE_MS: setting(z.coerce.number().int().positive().default(10_000)),
	WORKER_STUCK_SECONDS: setting(z.coerce.number().int().min(1).default(120)),
	TEAMS_ADAPTER: setting(z.enum(TEAMS_ADAPTERS, 'Neither simulator nor graph')),
	// In lowercase, as Microsoft gives app ids, so that a token's audience matches it.
	MICROSOFT_CLIENT_ID: setting(z.guid('Not a client id').transform((id) => id.toLowerCase())),
	MICROSOFT_CLIENT_SECRET: setting(z.string()),
	SIMULATOR_PORT: setting(port.default(8090))
};

type ServiceValues = z.infer<z.ZodObject<typeof serviceShape>>;
type ServicePorts = Pick<ServiceValues, 'HTTP_PORT' | 'METRICS_PORT' | 'SIMULATOR_PORT'>;

// A service's ports must all differ.
export function checkServicePorts(env: ServicePorts, context: z.RefinementCtx): void {
	if (env.HTTP_PORT === env.METRICS_PORT) {
		context.addIssue({ code: 'custom', path: ['METRICS_PORT'], message: 'Same as HTTP_PORT' });
	}
	if ([env.HTTP_PORT, env.METRICS_PORT].includes(env.SIMULATOR_PORT)) {
		context.addIssue({
			code: 'custom',
			path: ['SIMULATOR_PORT'],
			message: 'Same as HTTP_PORT or METRICS_PORT'
		});
	}
}

const bridgeSchema = z
	.object({
		...registrationShape,
		...serviceShape,
		...twakeChatShape,
		// The bridge reads its app registration's credential apart (credentialSchema below).
		MICROSOFT_CLIENT_SECRET: setting(z.string().optional()),
		DOUBLE_PUPPET_AS_TOKEN: doublePuppetShape.DOUBLE_PUPPET_AS_TOKEN,
		PUBLIC_URL: setting(httpUrl),
		TOKEN_ENCRYPTION_KEY: setting(encryptionKey),
		SIGN_IN_TIMEOUT_SECONDS: setting(z.coerce.number().int().min(1).max(900).default(600)),
		// Where Microsoft sends the browser back after a sign-in, under the bridge's public address by
		// default, and what each OAuth state starts with: a platform that runs several bridges serves
		// one callback for them all and finds each sign-in's bridge by the state.
		SIGN_IN_REDIRECT_URI: setting(httpUrl.optional()),
		SIGN_IN_STATE_PREFIX: setting(
			z
				.string()
				.regex(/^[A-Za-z0-9._~-]{1,64}$/, 'Not up to 64 letters, digits or . _ ~ -')
				.optional()
		),
		// Seven days by default (ADR 0008). The Teams message names the day the URL expires without
		// its year, which a lifetime of a month at most leaves plain.
		FILE_URL_LIFETIME_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.max(31 * 24 * 60 * 60)
				.default(7 * 24 * 60 * 60)
		),
		// On by default (ADR 0008); off for an organization that refuses addresses that open for
		// whoever has them.
		FILE_URLS_ENABLED: setting(z.stringbool().default(true)),
		// The bridge's language: French unless its admin chooses another of the seven (#352). It is not
		// named LANGUAGE, which gettext reads from a shell's environment (`en_US:en`): a bridge started
		// from such a shell would refuse to start.
		BRIDGE_LANGUAGE: setting(z.enum(LANGUAGES).default(DEFAULT_LANGUAGE)),
		// Off by default, so that a bridge outside the platform writes in its own language alone. The
		// platform turns it on for the bridges it runs, whose homeserver is Twake Chat's: the bridge
		// then asks the organization's Twake Chat server which language each person chose (#352).
		PERSON_LANGUAGES_FROM_TWAKE_CHAT: setting(z.stringbool().default(false)),
		// Thirty seconds by default: the bridge does not ask that server for a person's language again
		// that long after it failed to answer, so that a server down costs a notice no wait. Shorter
		// serves tests.
		PERSON_LANGUAGE_PAUSE_SECONDS: setting(z.coerce.number().int().min(1).default(30)),
		SIMULATOR_PUBLIC_URL: setting(httpUrl.default('http://localhost:8090')),
		SIMULATOR_STATE_FILE: setting(z.string().optional()),
		// Microsoft keeps a Teams chatMessage subscription between 45 minutes and three days
		// (feasibility study, §4.4).
		SUBSCRIPTION_LIFETIME_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(45 * 60)
				.max(3 * 24 * 60 * 60)
				.default(24 * 60 * 60)
		),
		SUBSCRIPTION_RENEWAL_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(45 * 60)
		),
		// A day by default: Microsoft allows an app to read a Teams resource without a notification
		// once a day (ADR 0005). Shorter serves tests.
		RECONCILIATION_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(24 * 60 * 60)
		),
		// A day by default (decisions, 2026-12-14): a ghost's photo serves that long before the bridge
		// reads it again. Shorter serves tests.
		PHOTO_REREAD_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(24 * 60 * 60)
		),
		// An hour by default (#37): an allowlisted Matrix account that does not exist yet is looked for
		// that often, since Twake Chat makes one when its user first signs in. Shorter serves tests.
		MATRIX_ACCOUNT_LOOKUP_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(60 * 60)
		),
		TEAMS_RETRY_ATTEMPTS: setting(z.coerce.number().int().min(1).max(100).default(8)),
		TEAMS_RETRY_SECONDS: setting(z.coerce.number().int().min(1).default(600)),
		// Half a minute by default (#428): no page of Microsoft's says how soon a read of a message lists
		// a reaction just set, and no run showed a read that did not, so that a reaction the bridge set
		// from Twake Chat is taken back from the portal room, as the message no longer lists it, only once
		// it was set that long ago. Shorter serves tests.
		REACTION_LISTING_SECONDS: setting(z.coerce.number().int().min(1).default(30)),
		// A day by default (decisions, 2026-12-17): a call of the homeserver outbox that fails for now
		// is tried again until it was queued that long, so that the outbox outlasts a day's homeserver
		// outage (#210). Shorter serves tests.
		HOMESERVER_OUTBOX_RETRY_SECONDS: setting(
			z.coerce
				.number()
				.int()
				.min(1)
				.default(24 * 60 * 60)
		),
		// None by default (decisions, 2026-12-30): the bridge keeps the ids of a message that crossed as
		// long as its portal room, so that a deletion made in Teams reaches Twake Chat however old the
		// message is. A retention suits a homeserver that itself erases the messages past an age: the
		// bridge then forgets them too, and shows no older message for the first time, since it could
		// not tell that it had already. Shorter serves tests.
		MESSAGE_ID_RETENTION_SECONDS: setting(z.coerce.number().int().min(1).optional()),
		// Off by default. The platform turns it on for the last start of a bridge it deletes (#318):
		// that start ends every link whatever the allowlist says, and closes the bridge's rooms in
		// Twake Chat.
		BEING_REMOVED: setting(z.stringbool().default(false))
	})
	.superRefine(checkServicePorts)
	.refine((env) => env.SUBSCRIPTION_RENEWAL_SECONDS < env.SUBSCRIPTION_LIFETIME_SECONDS, {
		path: ['SUBSCRIPTION_RENEWAL_SECONDS'],
		error: 'Not shorter than SUBSCRIPTION_LIFETIME_SECONDS'
	});

// The bridge's app registration authenticates with a client secret or with a certificate and its
// private key, one of the two. Read apart from the other settings, as the directory is, so that a
// missing credential shows among their problems.
const credentialSchema = z
	.object({
		MICROSOFT_CLIENT_SECRET: setting(z.string().optional()),
		MICROSOFT_CLIENT_CERTIFICATE: setting(certificateSetting.optional()),
		MICROSOFT_CLIENT_PRIVATE_KEY: setting(privateKeySetting.optional())
	})
	.superRefine(checkClientCredential);

interface ClientCredentialValues {
	readonly MICROSOFT_CLIENT_SECRET?: string | undefined;
	readonly MICROSOFT_CLIENT_CERTIFICATE?: X509Certificate | undefined;
	readonly MICROSOFT_CLIENT_PRIVATE_KEY?: KeyObject | undefined;
}

// A client secret, or a certificate with its own private key, never both nor neither. The
// assertion is signed with PS256, which takes an RSA key alone.
function checkClientCredential(env: ClientCredentialValues, context: z.RefinementCtx): void {
	const secret = env.MICROSOFT_CLIENT_SECRET;
	const certificate = env.MICROSOFT_CLIENT_CERTIFICATE;
	const privateKey = env.MICROSOFT_CLIENT_PRIVATE_KEY;
	const fail = (key: string, message: string): void => {
		context.addIssue({ code: 'custom', path: [key], message });
	};
	if (secret !== undefined && (certificate !== undefined || privateKey !== undefined)) {
		fail('MICROSOFT_CLIENT_SECRET', 'Both a client secret and a certificate: set one');
	} else if (secret === undefined && certificate === undefined && privateKey === undefined) {
		fail(
			'MICROSOFT_CLIENT_SECRET',
			'Neither a client secret nor MICROSOFT_CLIENT_CERTIFICATE with its private key'
		);
	} else if (certificate !== undefined && privateKey === undefined) {
		fail('MICROSOFT_CLIENT_PRIVATE_KEY', 'A certificate without its private key');
	} else if (certificate === undefined && privateKey !== undefined) {
		fail('MICROSOFT_CLIENT_CERTIFICATE', 'A private key without its certificate');
	} else if (certificate !== undefined && privateKey !== undefined) {
		if (privateKey.asymmetricKeyType !== 'rsa') {
			fail('MICROSOFT_CLIENT_PRIVATE_KEY', 'Not an RSA private key');
		} else if (!certificate.checkPrivateKey(privateKey)) {
			fail('MICROSOFT_CLIENT_PRIVATE_KEY', 'Not the certificate’s private key');
		}
	}
}

export interface RegistrationSettings {
	readonly homeserverName: string;
	readonly appserviceId: string;
	readonly appserviceUrl: string;
	readonly asToken: string;
	readonly hsToken: string;
	readonly botLocalpart: string;
	readonly ghostLocalpartPrefix: string;
}

// What the double-puppeting registration is made from: it lets the bridge act as each internal
// user on the allowlist.
export interface DoublePuppetSettings extends Pick<
	RegistrationSettings,
	'appserviceId' | 'botLocalpart'
> {
	readonly doublePuppetToken: string;
	readonly allowlist: readonly AllowlistEntry[];
}

export interface SentrySettings {
	readonly dsn: string;
	readonly environment: string | null;
	readonly release: string | null;
}

export interface Tenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomains: readonly string[];
}

export interface Tenants {
	readonly home: Tenant;
	readonly partners: readonly Tenant[];
}

// The tenants a bridge of the platform holds: those of a bridge that waits for its home tenant
// have none, where a bridge needs its home tenant to start.
export interface HeldTenants {
	readonly home?: Tenant | null;
	readonly partners: readonly Tenant[];
}

export function listTenants(tenants: HeldTenants): readonly Tenant[] {
	return tenants.home === undefined || tenants.home === null
		? tenants.partners
		: [tenants.home, ...tenants.partners];
}

// An internal user the bridge admin allows to link: their Matrix account, the address their
// Teams accounts carry, and the tenants where they have one, among which the tenants whose setup is
// still being prepared for them, which the bridge bot gives no sign-in URL of yet.
export interface AllowlistEntry {
	readonly matrixUserId: string;
	readonly email: string;
	readonly tenantIds: readonly string[];
	readonly preparingTenantIds: readonly string[];
}

export interface MicrosoftClient {
	readonly clientId: string;
	readonly clientSecret: string;
}

// An app registration that authenticates with a certificate credential instead of a secret.
export interface CertificateClient {
	readonly clientId: string;
	readonly credential: ClientCertificate;
}

// How the bridge's app registration authenticates to Microsoft's token endpoint.
export type ConfidentialClient = MicrosoftClient | CertificateClient;

export function isCertificateClient(client: ConfidentialClient): client is CertificateClient {
	return 'credential' in client;
}

export interface SimulatorSettings {
	readonly port: number;
	readonly publicUrl: string;
	// Where the simulator keeps what Microsoft holds from one process to the next, or null.
	readonly stateFile: string | null;
}

export interface SubscriptionSettings {
	readonly lifetimeMs: number;
	readonly renewalMs: number;
}

// How far the bridge tries again a message whose call to Teams may pass later: at most this many
// attempts, the last within this time of the message.
export interface RetrySettings {
	readonly maxAttempts: number;
	readonly maxMs: number;
}

// What every service of the repository reads alike, from the settings of `serviceShape`.
export interface ServiceSettings {
	readonly databaseUrl: string;
	readonly httpHost: string;
	readonly httpPort: number;
	readonly metricsPort: number;
	readonly logLevel: LogLevel;
	readonly shutdownDeadlineMs: number;
	// How long a pass of a worker may run before live turns false.
	readonly workerStuckMs: number;
	readonly teamsAdapter: TeamsAdapterKind;
	// The app registration the service acts as.
	readonly microsoft: MicrosoftClient;
}

export interface Config extends RegistrationSettings, Omit<ServiceSettings, 'microsoft'> {
	// The app registration the bridge acts as, with a secret or a certificate.
	readonly microsoft: ConfidentialClient;
	// The double-puppeting registration's token: the bridge acts with it as a linked internal user.
	readonly doublePuppetToken: string;
	readonly homeserverUrl: string;
	readonly sentry: SentrySettings | null;
	// Where browsers and Microsoft reach the bridge: the sign-in URLs, the sign-in callback, the
	// notification and lifecycle URLs of the subscriptions, and the file URLs.
	readonly publicUrl: string;
	readonly twakeChatUrl: string;
	readonly tokenEncryptionKey: Buffer;
	readonly signInTimeoutMs: number;
	// The sign-in's redirect URI, or null for the one under the public address.
	readonly signInRedirectUri: string | null;
	readonly signInStatePrefix: string;
	readonly fileUrlLifetimeMs: number;
	readonly fileUrlsEnabled: boolean;
	// What speaks to a whole room, as the topic of each portal room, and the file details of a Teams
	// message, are written in it, and so is the bridge bot unless the bridge asks each person's
	// language.
	readonly bridgeLanguage: Language;
	// Whether the bridge asks the organization's Twake Chat server for each person's language, and
	// how long it then goes without asking after that server failed to answer.
	readonly personLanguagesFromTwakeChat: boolean;
	readonly personLanguagePauseMs: number;
	readonly simulator: SimulatorSettings;
	readonly subscriptions: SubscriptionSettings;
	readonly retries: RetrySettings;
	// How long after the bridge set a reaction in Teams a read of the message may still not list it.
	readonly reactionListingMs: number;
	// How long after its queuing a call of the homeserver outbox that fails for now is still tried
	// again.
	readonly homeserverOutboxRetryMs: number;
	// How long the bridge keeps the ids of a message that crossed, or null for as long as its portal
	// room.
	readonly messageIdRetentionMs: number | null;
	// Whether this start is the bridge's last, as the platform starts the bridge it deletes.
	readonly isBeingRemoved: boolean;
	// How long after its cursor each link's chats are read again, whatever the notifications.
	readonly reconciliationMs: number;
	// How long a ghost's photo serves before the bridge reads it again.
	readonly photoRereadMs: number;
	// How long after a look the bridge bot looks again for the allowlisted Matrix accounts that did
	// not exist yet, to write first to those that now do.
	readonly matrixAccountLookupMs: number;
	readonly tenants: Tenants;
	readonly allowlist: readonly AllowlistEntry[];
}

// A problem names the variable and what is wrong with it, never its value: some are secrets.
export interface InvalidSetting {
	readonly key: string;
	readonly problem: string;
}

export type SettingsResult<T extends object> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly invalid: readonly InvalidSetting[] };

export function loadConfig(env: NodeJS.ProcessEnv): SettingsResult<Config> {
	const parsed = bridgeSchema.safeParse(env);
	const directory = directorySchema.safeParse(env);
	const credential = credentialSchema.safeParse(env);
	if (!parsed.success || !directory.success || !credential.success) {
		return { ok: false, invalid: listFailedParses(env, [parsed, directory, credential]) };
	}
	const values = parsed.data;
	return {
		ok: true,
		value: {
			...toRegistrationSettings(values),
			...toCommonServiceSettings(values),
			microsoft: toConfidentialClient({
				...credential.data,
				MICROSOFT_CLIENT_ID: values.MICROSOFT_CLIENT_ID
			}),
			doublePuppetToken: values.DOUBLE_PUPPET_AS_TOKEN,
			homeserverUrl: values.HOMESERVER_URL,
			sentry: toSentrySettings(values),
			publicUrl: values.PUBLIC_URL,
			twakeChatUrl: values.TWAKE_CHAT_URL,
			tokenEncryptionKey: values.TOKEN_ENCRYPTION_KEY,
			signInTimeoutMs: values.SIGN_IN_TIMEOUT_SECONDS * 1_000,
			signInRedirectUri: values.SIGN_IN_REDIRECT_URI ?? null,
			signInStatePrefix: values.SIGN_IN_STATE_PREFIX ?? '',
			fileUrlLifetimeMs: values.FILE_URL_LIFETIME_SECONDS * 1_000,
			fileUrlsEnabled: values.FILE_URLS_ENABLED,
			bridgeLanguage: values.BRIDGE_LANGUAGE,
			personLanguagesFromTwakeChat: values.PERSON_LANGUAGES_FROM_TWAKE_CHAT,
			personLanguagePauseMs: values.PERSON_LANGUAGE_PAUSE_SECONDS * 1_000,
			simulator: {
				port: values.SIMULATOR_PORT,
				publicUrl: values.SIMULATOR_PUBLIC_URL,
				stateFile: values.SIMULATOR_STATE_FILE ?? null
			},
			subscriptions: {
				lifetimeMs: values.SUBSCRIPTION_LIFETIME_SECONDS * 1_000,
				renewalMs: values.SUBSCRIPTION_RENEWAL_SECONDS * 1_000
			},
			retries: {
				maxAttempts: values.TEAMS_RETRY_ATTEMPTS,
				maxMs: values.TEAMS_RETRY_SECONDS * 1_000
			},
			reactionListingMs: values.REACTION_LISTING_SECONDS * 1_000,
			homeserverOutboxRetryMs: values.HOMESERVER_OUTBOX_RETRY_SECONDS * 1_000,
			messageIdRetentionMs:
				values.MESSAGE_ID_RETENTION_SECONDS === undefined
					? null
					: values.MESSAGE_ID_RETENTION_SECONDS * 1_000,
			isBeingRemoved: values.BEING_REMOVED,
			reconciliationMs: values.RECONCILIATION_SECONDS * 1_000,
			photoRereadMs: values.PHOTO_REREAD_SECONDS * 1_000,
			matrixAccountLookupMs: values.MATRIX_ACCOUNT_LOOKUP_SECONDS * 1_000,
			tenants: directory.data.tenants,
			allowlist: directory.data.allowlist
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

// The app registration alone, as the contract suite against Graph takes it: its client id, and a
// client secret or a certificate with its private key, checked as the bridge checks them.
export function loadConfidentialClient(env: NodeJS.ProcessEnv): SettingsResult<ConfidentialClient> {
	const parsed = z.object({ MICROSOFT_CLIENT_ID: serviceShape.MICROSOFT_CLIENT_ID }).safeParse(env);
	const credential = credentialSchema.safeParse(env);
	if (!parsed.success || !credential.success) {
		return { ok: false, invalid: listFailedParses(env, [parsed, credential]) };
	}
	return { ok: true, value: toConfidentialClient({ ...credential.data, ...parsed.data }) };
}

export function loadDoublePuppetSettings(
	env: NodeJS.ProcessEnv
): SettingsResult<DoublePuppetSettings> {
	const parsed = z.object(doublePuppetShape).safeParse(env);
	const directory = directorySchema.safeParse(env);
	if (!parsed.success || !directory.success) {
		return { ok: false, invalid: listFailedParses(env, [parsed, directory]) };
	}
	return {
		ok: true,
		value: {
			appserviceId: parsed.data.APPSERVICE_ID,
			botLocalpart: parsed.data.BOT_LOCALPART,
			doublePuppetToken: parsed.data.DOUBLE_PUPPET_AS_TOKEN,
			allowlist: directory.data.allowlist
		}
	};
}

// Sentry starts before the rest of the configuration is read; an invalid value leaves it off, and
// the bridge then stops on the full list of invalid settings.
export function loadSentrySettings(env: NodeJS.ProcessEnv): SentrySettings | null {
	const parsed = z.object(sentryShape).safeParse(env);
	return parsed.success ? toSentrySettings(parsed.data) : null;
}

type RegistrationValues = z.infer<z.ZodObject<typeof registrationShape>>;
type SentryValues = z.infer<z.ZodObject<typeof sentryShape>>;

export function toServiceSettings(values: ServiceValues): ServiceSettings {
	return {
		...toCommonServiceSettings(values),
		microsoft: {
			clientId: values.MICROSOFT_CLIENT_ID,
			clientSecret: values.MICROSOFT_CLIENT_SECRET
		}
	};
}

// The service settings but the app registration's credential, which the bridge reads its own way.
function toCommonServiceSettings(
	values: Omit<ServiceValues, 'MICROSOFT_CLIENT_SECRET'>
): Omit<ServiceSettings, 'microsoft'> {
	return {
		databaseUrl: values.DATABASE_URL,
		httpHost: values.HTTP_HOST,
		httpPort: values.HTTP_PORT,
		metricsPort: values.METRICS_PORT,
		logLevel: values.LOG_LEVEL,
		shutdownDeadlineMs: values.SHUTDOWN_DEADLINE_MS,
		workerStuckMs: values.WORKER_STUCK_SECONDS * 1_000,
		teamsAdapter: values.TEAMS_ADAPTER
	};
}

// The bridge's credential, which checkClientCredential let through: a secret, or a certificate
// with its own key.
function toConfidentialClient(
	values: ClientCredentialValues & { readonly MICROSOFT_CLIENT_ID: string }
): ConfidentialClient {
	const {
		MICROSOFT_CLIENT_ID: clientId,
		MICROSOFT_CLIENT_SECRET: clientSecret,
		MICROSOFT_CLIENT_CERTIFICATE: certificate,
		MICROSOFT_CLIENT_PRIVATE_KEY: privateKey
	} = values;
	if (certificate !== undefined && privateKey !== undefined) {
		return { clientId, credential: { certificate, privateKey } };
	}
	if (clientSecret === undefined) throw new Error('The settings checked no client credential');
	return { clientId, clientSecret };
}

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

// Settings may be parsed apart, as the directory is, and the problems of all are listed together.
export function listFailedParses(
	env: NodeJS.ProcessEnv,
	parses: readonly z.ZodSafeParseResult<unknown>[]
): InvalidSetting[] {
	return parses.flatMap((parse) => (parse.success ? [] : listInvalidSettings(env, parse.error)));
}

export function listInvalidSettings(env: NodeJS.ProcessEnv, error: z.ZodError): InvalidSetting[] {
	return error.issues.map((issue) => {
		const [first, ...within] = issue.path;
		const key = String(first);
		const value = env[key];
		// An unset setting a schema requires is missing; a check across settings, as of the client
		// credential, says its own why.
		if ((value === undefined || value === '') && issue.code !== 'custom') {
			return { key, problem: 'Missing' };
		}
		const where = within.length > 0 ? ` at ${within.map(String).join('.')}` : '';
		return { key, problem: `${issue.message}${where}` };
	});
}

function isUnique(values: readonly string[]): boolean {
	return new Set(values).size === values.length;
}

// Tenant names are compared as people type them in commands.
export function normalizeName(name: string): string {
	return name.trim().toLowerCase();
}
