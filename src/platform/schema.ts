import { sql } from 'drizzle-orm';
import {
	bigint,
	check,
	index,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

// The platform's tables live in a Postgres schema of their own, as the notification service's do.
export const platform = pgSchema('platform');

// What a bridge without a home tenant is in, as the admin API and its command line say it: its
// database exists, and it is registered nowhere and has no process.
export const WAITING_FOR_HOME_TENANT = 'waiting for its home tenant';

// A bridge is `creating` until every step of its creation passed, then `running`, or waiting for its
// home tenant when it has none; `deleting` from its deletion's first step until its last, then
// `deleted`.
export const BRIDGE_STATES = [
	'creating',
	WAITING_FOR_HOME_TENANT,
	'running',
	'deleting',
	'deleted'
] as const;
export type BridgeState = (typeof BRIDGE_STATES)[number];

// The bridge of each Twake Workplace B2B organization the platform runs (ADR 0009): where its
// organization's Twake Chat is, its tenants and allowlist in the bridge's own format, and its
// tokens and keys sealed with the platform's key. An organization has one bridge that is not
// deleted.
export const bridges = platform.table(
	'bridges',
	{
		id: text('id').primaryKey(),
		organizationId: text('organization_id').notNull(),
		serverName: text('server_name').notNull(),
		homeserverUrl: text('homeserver_url').notNull(),
		twakeChatUrl: text('twake_chat_url').notNull(),
		tenants: jsonb('tenants').notNull(),
		allowlist: jsonb('allowlist').notNull(),
		secrets: text('secrets').notNull(),
		secretsKeyId: text('secrets_key_id').notNull(),
		state: text('state', { enum: BRIDGE_STATES }).notNull().default('creating'),
		// The step of the creation or the deletion that failed last, until it passes, or of the change of
		// a waiting bridge's tenants that registers it and starts it, or takes its registrations away.
		failedStep: text('failed_step'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('bridges_one_per_organization')
			.on(table.organizationId)
			.where(sql`state <> 'deleted'`)
	]
);

// Who made a change: the command line, which holds the admin token, or a person the console
// signed in through Twake's single sign-on, by the SSO's subject and the address it gave.
export const TRACE_AUTHOR_KINDS = ['command-line', 'person'] as const;
export type TraceAuthorKind = (typeof TRACE_AUTHOR_KINDS)[number];

// How a change ended, in the admin API's own words: `done`, one of the refusals it answers with
// (`invalid`, `not found`, `not running`, `exists`, `home tenant exists`, or, for a connection URL
// that cannot be revoked, `used`, `expired` or `revoked`), or `failed` at a step.
export const TRACE_OUTCOMES = [
	'done',
	'invalid',
	'not found',
	'not running',
	'exists',
	'home tenant exists',
	'used',
	'expired',
	'revoked',
	'failed'
] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

export const TRACE_TARGET_KINDS = ['bridge', 'tenant', 'matrix-user', 'connection'] as const;
export type TraceTargetKind = (typeof TRACE_TARGET_KINDS)[number];

export const TRACE_TARGET_CHANGES = ['added', 'changed', 'removed'] as const;
export type TraceTargetChange = (typeof TRACE_TARGET_CHANGES)[number];

// What a change touched, by id alone: a bridge's, a tenant's, a Matrix user's or a connection URL's,
// and what the change did to it, if it did.
export interface TraceTarget {
	readonly kind: TraceTargetKind;
	readonly id: string;
	readonly change: TraceTargetChange | null;
}

// The trace of the platform: one record for each change made through its admin API or its console,
// written once the change ended. It holds ids, never a message's content, a token or a URL, and it
// stays when the bridge it names is deleted. A record's id grows with the order they were written
// in, which is the order of the trace.
export const trace = platform.table(
	'trace',
	{
		id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
		at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
		authorKind: text('author_kind', { enum: TRACE_AUTHOR_KINDS }).notNull(),
		// A person's subject and address at the SSO, which a change by the command line has none of.
		authorSubject: text('author_subject'),
		authorEmail: text('author_email'),
		// The organization the change is about, unknown for a change that names no bridge of the platform.
		organizationId: text('organization_id'),
		// A change's name, such as `allowlist.set`: the platform's code lists them, and a new change
		// needs no migration.
		action: text('action').notNull(),
		targets: jsonb('targets').$type<readonly TraceTarget[]>().notNull(),
		outcome: text('outcome', { enum: TRACE_OUTCOMES }).notNull(),
		// For a change that failed: the step it stopped at, and why, as the admin API answers them.
		step: text('step'),
		reason: text('reason')
	},
	(table) => [
		index('trace_by_organization').on(table.organizationId, table.id),
		check(
			'trace_person_has_subject_and_email',
			sql`${table.authorKind} <> 'person' or (${table.authorSubject} is not null and ${table.authorEmail} is not null)`
		)
	]
);

// What a tenant becomes in the bridge it connects to: its home tenant, or one of its partner tenants.
export const CONNECTION_ROLES = ['home', 'partner'] as const;
export type ConnectionRole = (typeof CONNECTION_ROLES)[number];

// Why a connection did not go through, in the words the pages of the platform and the admin API
// share.
export const CONNECTION_FAILURES = [
	'unknown',
	'used',
	'expired',
	'revoked',
	'step expired',
	'bridge unavailable',
	'home tenant exists',
	'consent refused',
	'sign-in refused',
	'other tenant',
	'unusable organization',
	'already connected',
	'name taken',
	'credentials rejected',
	'microsoft unavailable',
	'not connected'
] as const;
export type ConnectionFailure = (typeof CONNECTION_FAILURES)[number];

// The connection URLs a platform admin asked for, to give a tenant admin. The URL's token is not
// kept, a hash of it is: whoever reads the database cannot rebuild a URL. A connection stays pending
// until its tenant is connected, which sets its tenant and its time, until it expires, or until it
// is revoked, which keeps its row, so that its page can say so.
export const connections = platform.table(
	'connections',
	{
		id: uuid('id').primaryKey().defaultRandom(),
		bridgeId: text('bridge_id')
			.notNull()
			.references(() => bridges.id),
		role: text('role', { enum: CONNECTION_ROLES }).notNull(),
		tokenHash: text('token_hash').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		usedAt: timestamp('used_at', { withTimezone: true }),
		tenantId: uuid('tenant_id'),
		revokedAt: timestamp('revoked_at', { withTimezone: true }),
		// Who asked for the URL, as the trace names an author: its use is recorded under them, since
		// the tenant admin who uses it has no account to be named by.
		authorKind: text('author_kind', { enum: TRACE_AUTHOR_KINDS }).notNull().default('command-line'),
		authorSubject: text('author_subject'),
		authorEmail: text('author_email'),
		// Why the last attempt through the URL failed, and when, for whoever gave it to see why a
		// tenant did not connect.
		failure: text('failure', { enum: CONNECTION_FAILURES }),
		failedAt: timestamp('failed_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('connections_token_hash').on(table.tokenHash),
		check(
			'connections_person_has_subject_and_email',
			sql`${table.authorKind} <> 'person' or (${table.authorSubject} is not null and ${table.authorEmail} is not null)`
		)
	]
);

// The two legs a tenant admin goes through on Microsoft's pages, consent then sign-in.
export const CONNECTION_STEPS = ['consent', 'sign-in'] as const;
export type ConnectionStep = (typeof CONNECTION_STEPS)[number];

// A leg of a connection that Microsoft sends the browser back from, found by its state's hash, which
// serves once. The sign-in's leg holds the tenant that consented and the PKCE verifier, sealed.
export const connectionAttempts = platform.table('connection_attempts', {
	stateHash: text('state_hash').primaryKey(),
	connectionId: uuid('connection_id')
		.notNull()
		.references(() => connections.id, { onDelete: 'cascade' }),
	step: text('step', { enum: CONNECTION_STEPS }).notNull(),
	tenantId: uuid('tenant_id'),
	codeVerifier: text('code_verifier'),
	keyId: text('key_id'),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
});

// What the console refuses though Twake's SSO still vouches for it: a session that ended, by its id
// at the SSO, which the SSO's back-channel logout names, and the access token of a person who signed
// out of the console, by its hash. A row expires after the last moment what it names can be used,
// and the expired rows go as others are added.
export const CONSOLE_REVOCATION_KINDS = ['session', 'token'] as const;
export type ConsoleRevocationKind = (typeof CONSOLE_REVOCATION_KINDS)[number];

export const consoleRevocations = platform.table(
	'console_revocations',
	{
		kind: text('kind', { enum: CONSOLE_REVOCATION_KINDS }).notNull(),
		key: text('key').notNull(),
		revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
	},
	(table) => [
		primaryKey({ columns: [table.kind, table.key] }),
		index('console_revocations_expires_at').on(table.expiresAt)
	]
);

// A copy of each bridge's link periods, which the statements read, and which stays once the
// bridge's own database is gone: a period copied again takes its end.
export const linkPeriods = platform.table(
	'link_periods',
	{
		bridgeId: text('bridge_id').notNull(),
		periodId: uuid('period_id').notNull(),
		matrixUserId: text('matrix_user_id').notNull(),
		tenantId: uuid('tenant_id').notNull(),
		startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
		endedAt: timestamp('ended_at', { withTimezone: true })
	},
	(table) => [primaryKey({ columns: [table.bridgeId, table.periodId] })]
);
