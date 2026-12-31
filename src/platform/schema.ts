import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	check,
	index,
	type AnyPgColumn,
	type CheckBuilder,
	jsonb,
	pgSchema,
	primaryKey,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';

import { DEFAULT_LANGUAGE, LANGUAGES } from '../i18n/languages.js';
import { AGREEMENT_LANGUAGES, type AgreementText } from './agreement/text.js';
import type { OptionalConsent } from './connections/optional-consents.js';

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

// Who made a change: the command line, which holds the admin token, or a person, whom the console
// signed in through Twake's single sign-on, by the SSO's subject and the address it gave, or whom
// Twake Pro or the Twake dashboard names by their address alone.
export const TRACE_AUTHOR_KINDS = ['command-line', 'person'] as const;
export type TraceAuthorKind = (typeof TRACE_AUTHOR_KINDS)[number];

// The application a change came through, and the role its person acted in: the one the call was let
// in with, kept as it was then. A record written before the platform kept them tells neither.
export const TRACE_APPLICATIONS = ['command-line', 'console', 'twake-pro', 'dashboard'] as const;
export type TraceApplication = (typeof TRACE_APPLICATIONS)[number];

export const TRACE_ROLES = ['platform-admin', 'organization-admin'] as const;
export type TraceRole = (typeof TRACE_ROLES)[number];

// The columns that keep an author, in the trace, in a connection URL, which is used under the author
// who asked for it, and in a bridge, for the work that goes on with it.
type AuthorColumnRefs = Record<
	'authorKind' | 'authorApplication' | 'authorRole' | 'authorSubject' | 'authorEmail',
	AnyPgColumn
>;

// What an author's columns may hold, one rule to a check so that a refusal says which. The command
// line has no person and no role; a person has an address, and a role with the application that
// tells it; and a person has a subject unless an application names them, since only the console
// signs them in through Twake's single sign-on. Before the platform kept the application and the
// role, a person had a subject and neither of them. Each rule is a boolean whatever the columns
// hold, since a check that comes out null lets the row in.
function makeAuthorChecks(prefix: string, author: AuthorColumnRefs): CheckBuilder[] {
	const { authorKind, authorApplication, authorRole, authorSubject, authorEmail } = author;
	return [
		check(
			`${prefix}_command_line_has_no_person`,
			sql`${authorKind} <> 'command-line' or (${authorRole} is null and ${authorSubject} is null and ${authorEmail} is null and (${authorApplication} is null or ${authorApplication} = 'command-line'))`
		),
		check(
			`${prefix}_person_has_address_and_role_with_application`,
			sql`${authorKind} <> 'person' or (${authorEmail} is not null and (${authorApplication} is null) = (${authorRole} is null) and (${authorApplication} is null or ${authorApplication} in ('console', 'dashboard', 'twake-pro')))`
		),
		check(
			`${prefix}_person_has_subject_unless_named_by_application`,
			sql`${authorKind} <> 'person' or (${authorSubject} is null) = (${authorApplication} is not null and ${authorApplication} in ('dashboard', 'twake-pro'))`
		)
	];
}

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
		// Whether that address is the one the environment's pattern gives the organization, which the
		// platform then gives again each time it starts, so that a bridge reaches its homeserver at its
		// new address after a rename (#317): decided when the creation is saved. False for an address a
		// platform admin typed, which the platform keeps. Null for a bridge made before the platform kept
		// it, or while no pattern was set: it follows from the first start at which its address is the
		// pattern's.
		homeserverUrlFollowsPattern: boolean('homeserver_url_follows_pattern'),
		twakeChatUrl: text('twake_chat_url').notNull(),
		// The bridge's language (#352), which its start gives it as its setting. French until a platform
		// admin chooses another.
		language: text('language', { enum: LANGUAGES }).notNull().default(DEFAULT_LANGUAGE),
		// Whether a file sent from Twake Chat reaches Teams as a file URL, until a platform admin turns
		// them off for an organization that refuses addresses that open for whoever has them.
		fileUrlsEnabled: boolean('file_urls_enabled').notNull().default(true),
		tenants: jsonb('tenants').notNull(),
		allowlist: jsonb('allowlist').notNull(),
		secrets: text('secrets').notNull(),
		secretsKeyId: text('secrets_key_id').notNull(),
		state: text('state', { enum: BRIDGE_STATES }).notNull().default('creating'),
		// The step of the creation or the deletion that failed last, until it passes, or of the change of
		// a waiting bridge's tenants that registers it and starts it, or takes its registrations away.
		failedStep: text('failed_step'),
		// Why that step failed, in the platform's own words, which name no person and no address: it goes
		// and comes with the step.
		failedReason: text('failed_reason'),
		// Whether the control plane may hold the bridge's registrations, which only it can take off the
		// organization's Synapse: saved before each call that may register the bridge, since a call whose
		// answer was lost may have, and saved false again when the control plane refused the call, which
		// registered nothing. False only for a bridge that was never registered, whose deletion asks the
		// control plane nothing, whatever the state of its organization. True for each bridge made before
		// the platform kept it, of which nothing proves that.
		mayBeRegistered: boolean('may_be_registered').notNull().default(false),
		// Who asked for the creation or the deletion that goes on, `creating` or `deleting` with no failed
		// step, kept as an author is kept anywhere: the platform that starts after a stop goes on with it
		// and records it under them. None once the work ended or stopped at a step.
		askedByKind: text('asked_by_kind', { enum: TRACE_AUTHOR_KINDS }),
		askedByApplication: text('asked_by_application', { enum: TRACE_APPLICATIONS }),
		askedByRole: text('asked_by_role', { enum: TRACE_ROLES }),
		askedBySubject: text('asked_by_subject'),
		askedByEmail: text('asked_by_email'),
		createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		deletedAt: timestamp('deleted_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('bridges_one_per_organization')
			.on(table.organizationId)
			.where(sql`state <> 'deleted'`),
		...makeAuthorChecks('bridges_asker', {
			authorKind: table.askedByKind,
			authorApplication: table.askedByApplication,
			authorRole: table.askedByRole,
			authorSubject: table.askedBySubject,
			authorEmail: table.askedByEmail
		}),
		// Nobody has asked, or somebody has: no column of an author without its kind, which the checks
		// above, true for a kind that is null, would let in.
		check(
			'bridges_asker_has_a_kind',
			sql`${table.askedByKind} is not null or (${table.askedByApplication} is null and ${table.askedByRole} is null and ${table.askedBySubject} is null and ${table.askedByEmail} is null)`
		)
	]
);

// How a change ended, in the admin API's own words: `done`, one of the refusals it answers with
// (`invalid`, `not found`, `not running`, `exists`, `agreement required`, `home tenant exists`,
// `by hand`, or, for a connection URL that cannot be revoked, `used`, `expired` or `revoked`), or
// `failed` at a step.
export const TRACE_OUTCOMES = [
	'done',
	'invalid',
	'not found',
	'not running',
	'exists',
	'agreement required',
	'home tenant exists',
	'by hand',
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
		authorApplication: text('author_application', { enum: TRACE_APPLICATIONS }),
		authorRole: text('author_role', { enum: TRACE_ROLES }),
		// A person's subject at the SSO, which only the console's have, and their address, which a change
		// by the command line has none of.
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
		// A person's records by their address in any capitals, as the Twake dashboard's filter by
		// person asks for them: newest first, from the person's own entries rather than from the
		// whole trace's. The filter writes this very expression (`makePersonCondition`, trace/store.ts),
		// since the planner reads the index only for a condition that writes it alike.
		index('trace_by_person').on(sql`lower(${table.authorEmail})`, table.id),
		...makeAuthorChecks('trace', table)
	]
);

// How a sponsor gave its agreement: on the page that its admin reads in Twake Pro, or on paper, which
// LINAGORA records.
export const AGREEMENT_FORMS = ['online', 'paper'] as const;
export type AgreementForm = (typeof AGREEMENT_FORMS)[number];

// The agreement that lets LINAGORA link an organization's people with Microsoft Teams, one for each
// bridge, since it ends with the service: a bridge made again asks for another. Its row is the proof of
// it: nothing changes it once it is written, and it stays when the bridge is deleted.
export const agreements = platform.table(
	'agreements',
	{
		bridgeId: text('bridge_id')
			.primaryKey()
			.references(() => bridges.id),
		form: text('form', { enum: AGREEMENT_FORMS }).notNull(),
		// What was accepted online: the version of the text, the language it was read in and its very
		// words, which stay as they were when the platform's text changes.
		version: text('version'),
		language: text('language', { enum: AGREEMENT_LANGUAGES }),
		text: jsonb('text').$type<AgreementText>(),
		// Who signed on paper. Online, the author is the person who accepted.
		signatory: text('signatory'),
		// What the person who accepted or signed is in their organization, in their own words.
		position: text('position').notNull(),
		// When it was accepted online, or the day it was signed on paper.
		acceptedAt: timestamp('accepted_at', { withTimezone: true }).notNull(),
		recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
		authorKind: text('author_kind', { enum: TRACE_AUTHOR_KINDS }).notNull(),
		authorApplication: text('author_application', { enum: TRACE_APPLICATIONS }),
		authorRole: text('author_role', { enum: TRACE_ROLES }),
		authorSubject: text('author_subject'),
		authorEmail: text('author_email')
	},
	(table) => [
		check(
			'agreements_hold_a_text_or_a_signatory',
			sql`(${table.form} = 'online' and ${table.version} is not null and ${table.language} is not null and ${table.text} is not null and ${table.signatory} is null) or (${table.form} = 'paper' and ${table.version} is null and ${table.language} is null and ${table.text} is null and ${table.signatory} is not null)`
		),
		...makeAuthorChecks('agreements', table)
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
	'other browser',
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
	'not connected',
	// An update URL's session met a session that is setting the tenant up: the URL stays pending.
	'setup running',
	// An update URL's tenant is not one that a session sets up any more: the bridge no longer holds it,
	// or it was connected again by hand. An expected case, which no fault of the platform causes.
	'no tenant setup'
] as const;
export type ConnectionFailure = (typeof CONNECTION_FAILURES)[number];

// A person chosen with a connection URL, who is to have access to the tenant that connects through it:
// their Matrix account, and the address of their Microsoft account there, as an entry of the allowlist
// has them. The tenant, which the entry names, is known only once it connects.
export interface ExpectedPerson {
	readonly matrixUserId: string;
	readonly email: string;
}

// The connection URLs a platform admin asked for, to give a tenant admin. The URL's token is not
// kept, a hash of it is: whoever reads the database cannot rebuild a URL. A connection stays pending
// until its tenant is connected, which sets its tenant and its time, until it expires, or until it
// is revoked, which keeps its row, so that its page can say so. An update URL is a connection for a
// tenant that is connected already, which `for_tenant_id` names: its session applies the changes
// waiting in that tenant, and no other.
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
		// The tenant that an update URL is for, null for a connection URL, whose tenant is the one that
		// connects through it.
		forTenantId: uuid('for_tenant_id'),
		// The people chosen with a connection URL, in the order they were given: none for an update URL,
		// whose people the allowlist names. They are kept while the URL is pending, and erased once it is
		// used, revoked or expired, or the bridge deleted.
		people: jsonb('people').$type<readonly ExpectedPerson[]>().notNull().default([]),
		revokedAt: timestamp('revoked_at', { withTimezone: true }),
		// Who asked for the URL, as the trace names an author: its use is recorded under them, since
		// the tenant admin who uses it has no account to be named by.
		authorKind: text('author_kind', { enum: TRACE_AUTHOR_KINDS }).notNull().default('command-line'),
		authorApplication: text('author_application', { enum: TRACE_APPLICATIONS }),
		authorRole: text('author_role', { enum: TRACE_ROLES }),
		authorSubject: text('author_subject'),
		authorEmail: text('author_email'),
		// Why the last attempt through the URL failed, and when, for whoever gave it to see why a
		// tenant did not connect.
		failure: text('failure', { enum: CONNECTION_FAILURES }),
		failedAt: timestamp('failed_at', { withTimezone: true })
	},
	(table) => [
		uniqueIndex('connections_token_hash').on(table.tokenHash),
		...makeAuthorChecks('connections', table)
	]
);

// The legs a tenant admin goes through on Microsoft's pages: the consent to the LINAGORA app then its
// sign-in, or the sign-in to the onboarding app, whose page is its consent page.
export const CONNECTION_STEPS = ['consent', 'sign-in', 'onboarding'] as const;
export type ConnectionStep = (typeof CONNECTION_STEPS)[number];

// A leg of a connection that Microsoft sends the browser back from, found by its state's hash, which
// serves once, and only to the browser that started it. The sign-in's leg holds the tenant that
// consented and the PKCE verifier, sealed.
export const connectionAttempts = platform.table('connection_attempts', {
	stateHash: text('state_hash').primaryKey(),
	connectionId: uuid('connection_id')
		.notNull()
		.references(() => connections.id, { onDelete: 'cascade' }),
	step: text('step', { enum: CONNECTION_STEPS }).notNull(),
	tenantId: uuid('tenant_id'),
	codeVerifier: text('code_verifier'),
	keyId: text('key_id'),
	// The hash of the value that the leg's cookie holds in the browser that started it. Null for a leg
	// that a platform from before the cookie saved, which is refused: it expires within its lifetime.
	browserHash: text('browser_hash'),
	expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
});

// The steps of a tenant setup that a session makes in the tenant, in the order it makes them: the
// LINAGORA app's enterprise application, the grant of its permissions, in a partner tenant the
// invitation of a guest account for each person whose allowlist entry names the tenant, the assignment
// of their accounts, and with it the removal of the assignment of the people who left, the deletion of the
// guest accounts of those people where an update session's tenant admin ticked it, the requirement of an
// assignment to sign in to the app, and the deletion of the onboarding app's own.
export const SETUP_STEPS = [
	'application',
	'grant',
	'invitation',
	'assignment',
	'deletion',
	'requirement',
	'cleanup'
] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

// Why the session left a person of the allowlist without an account assigned: the address matches
// no account of the tenant, or several, or, in a partner tenant, it is one of the tenant's own domains,
// which no guest account is made for, or it is one that Microsoft does not accept for a guest account.
export const LEFT_REASONS = [
	'no account',
	'several accounts',
	'own domain',
	'invalid address'
] as const;
export type LeftReason = (typeof LEFT_REASONS)[number];

// How the platform's session left a tenant it connected: `incomplete` from the tenant's connection
// until the last step passed, so that a session the platform did not survive leaves it so. A tenant
// with no row was set up by hand, or by nobody.
export const TENANT_SETUP_STATES = ['done', 'incomplete'] as const;
export type TenantSetupState = (typeof TENANT_SETUP_STATES)[number];

export const tenantSetups = platform.table(
	'tenant_setups',
	{
		bridgeId: text('bridge_id')
			.notNull()
			.references(() => bridges.id),
		tenantId: uuid('tenant_id').notNull(),
		state: text('state', { enum: TENANT_SETUP_STATES }).notNull(),
		// The first step left, which an `incomplete` setup that no step left has none of: a session
		// that the platform did not survive.
		failedStep: text('failed_step', { enum: SETUP_STEPS }),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
		// What a session that the platform follows keeps for the page that shows it, which only the
		// browser that started the session reads: the hash of the page's address, the name of the cookie
		// of the leg that came back, and the hash of the key that cookie holds. None for a setup that
		// the platform did not follow.
		connectionId: uuid('connection_id').references(() => connections.id, {
			onDelete: 'set null'
		}),
		pageHash: text('page_hash'),
		browserCookie: text('browser_cookie'),
		browserHash: text('browser_hash'),
		// The steps of the session as they run, and the people it left, for the page.
		progress: jsonb('progress'),
		// Null from the save that connects the tenant until the session starts its steps, and for a setup
		// that the platform did not follow.
		startedAt: timestamp('started_at', { withTimezone: true }),
		// Null while the session runs: a session that the platform did not survive is ended by the
		// platform's next start, still `incomplete`.
		endedAt: timestamp('ended_at', { withTimezone: true }),
		// The optional permissions that the LINAGORA app's tenant-wide grant held when the last session that
		// read it did (#389): words, not scopes. A column of its own, since each session rewrites `progress`.
		// A session that reads no grant leaves it as it was, and a tenant set up before the column holds none.
		optionalConsents: text('optional_consents')
			.array()
			.$type<OptionalConsent[]>()
			.notNull()
			.default(sql`'{}'::text[]`)
	},
	(table) => [
		primaryKey({ columns: [table.bridgeId, table.tenantId] }),
		uniqueIndex('tenant_setups_page_hash').on(table.pageHash)
	]
);

// An account that a tenant holds for a person of the allowlist, which a setup found or made: a partner
// tenant's guest account, or the account that already carried the person's address. It is kept by the
// account, not by the person, so that a person whose address changed in the allowlist keeps the account
// that an earlier address led to, which stays in the tenant, assigned and maybe made by the setup, for
// the changes and the departures that a later session sees. The person and the address that the account
// was found for, or made for, are columns: what the allowlist asks for, less what is recorded as done,
// is read from them. Whether the setup made the account is kept, so that only an account that it made is
// ever offered for deletion, and when the setup last saw it assigned to the LINAGORA app. The rows go
// with the bridge's data.
export const tenantAccounts = platform.table(
	'tenant_accounts',
	{
		bridgeId: text('bridge_id')
			.notNull()
			.references(() => bridges.id),
		tenantId: uuid('tenant_id').notNull(),
		// The account's object id in the tenant.
		accountId: text('account_id').notNull(),
		matrixUserId: text('matrix_user_id').notNull(),
		// The address that the account was found for or made for, in lowercase.
		address: text('address').notNull(),
		createdBySetup: boolean('created_by_setup').notNull(),
		// Null until a setup assigned the account or found it assigned.
		assignedAt: timestamp('assigned_at', { withTimezone: true }),
		updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()
	},
	(table) => [
		primaryKey({ columns: [table.bridgeId, table.tenantId, table.accountId] }),
		index('tenant_accounts_person').on(table.bridgeId, table.tenantId, table.matrixUserId)
	]
);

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
