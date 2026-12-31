import { createHash, randomUUID } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres, { type Sql, type TransactionSql } from 'postgres';
import { z } from 'zod';

import { makeSecretBox } from '../../src/infra/crypto.js';
import type { LinkKind } from '../../src/notices.js';
import { openSecrets } from '../../src/platform/bridges/secrets.js';
import type { TestAuthority } from './certificates.js';
import { runContainer, type Container } from './docker.js';
import { waitUntil } from './wait.js';

export const POSTGRES_IMAGE = 'postgres:17';
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
// A service's migrations: the folder drizzle-kit writes them to, and the table that records which of
// them ran, drizzle's own by default.
export interface Migrations {
	readonly folder: string;
	readonly table?: string;
}

const MIGRATIONS_FOLDER = join(ROOT, 'drizzle');
const BRIDGE_MIGRATIONS: Migrations = { folder: MIGRATIONS_FOLDER };
// The platform's, apart from the bridge's, in the table the platform's start reads.
export const PLATFORM_MIGRATIONS: Migrations = {
	folder: join(ROOT, 'drizzle-platform'),
	table: '__drizzle_migrations_platform'
};
// The notification service's, in the table its start reads.
export const NOTIFICATION_SERVICE_MIGRATIONS: Migrations = {
	folder: join(ROOT, 'drizzle-notification-service'),
	table: '__drizzle_migrations_notification_service'
};
// The journal of the migrations, which lists them in order by their tags, with the time drizzle-kit
// wrote each, which drizzle records as created_at once it applied it.
const migrationJournal = z.looseObject({
	entries: z.array(z.looseObject({ tag: z.string(), when: z.number() }))
});
// Short enough that most of the bridge's queries, transactions and locks meet the end of their
// connection.
const END_INTERVAL_MS = 20;
// The pools of the bridges that the files running at once keep, up to 28 connections each, must
// fit: at the server's limit postgres.js waits for a slot without an error. See docs/decisions.md,
// "The suite's Postgres allows 500 connections".
const MAX_CONNECTIONS = 500;

export interface PostgresServer {
	readonly adminUrl: string;
	readonly container: Container;
}

export async function startPostgres(): Promise<PostgresServer> {
	const password = randomUUID();
	const container = await runContainer([
		'--publish',
		'127.0.0.1::5432',
		'--env',
		`POSTGRES_PASSWORD=${password}`,
		'--tmpfs',
		'/var/lib/postgresql/data',
		POSTGRES_IMAGE,
		'-c',
		`max_connections=${String(MAX_CONNECTIONS)}`
	]);
	const port = await container.fetchHostPort(5432);
	const adminUrl = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
	await waitUntil(() => canQuery(adminUrl), 'Postgres to accept connections', {
		timeoutMs: 60_000
	});
	return { adminUrl, container };
}

// Where the server's certificate and key go in the container: Postgres refuses a key that is not
// its own user's or that others may read, and the folder they come from belongs to the machine's
// user, so the container's start copies them first, then runs the image's own entrypoint.
const TLS_DIRECTORY = '/var/lib/postgresql/tls';

// A Postgres that serves TLS with the certificate that an authority of its own signed, as a managed
// one does. It still takes a connection in clear, which the harness checks its readiness with.
export async function startPostgresWithTls(authority: TestAuthority): Promise<PostgresServer> {
	const password = randomUUID();
	const certificate = basename(authority.serverCertificateFile);
	const key = basename(authority.serverKeyFile);
	const container = await runContainer([
		'--publish',
		'127.0.0.1::5432',
		'--env',
		`POSTGRES_PASSWORD=${password}`,
		'--tmpfs',
		'/var/lib/postgresql/data',
		'--volume',
		`${authority.directory}:/authority:ro`,
		'--entrypoint',
		'sh',
		POSTGRES_IMAGE,
		'-c',
		[
			'set -e',
			`mkdir ${TLS_DIRECTORY}`,
			`cp /authority/${certificate} /authority/${key} ${TLS_DIRECTORY}/`,
			`chown postgres:postgres ${TLS_DIRECTORY}/${key}`,
			`chmod 600 ${TLS_DIRECTORY}/${key}`,
			`exec docker-entrypoint.sh postgres -c ssl=on -c ssl_cert_file=${TLS_DIRECTORY}/${certificate} -c ssl_key_file=${TLS_DIRECTORY}/${key}`
		].join('\n')
	]);
	const port = await container.fetchHostPort(5432);
	const adminUrl = `postgres://postgres:${password}@127.0.0.1:${port}/postgres`;
	await waitUntil(() => canQuery(adminUrl), 'Postgres to accept connections', {
		timeoutMs: 60_000
	});
	return { adminUrl, container };
}

export async function createDatabase(adminUrl: string): Promise<string> {
	const name = `bridge_${randomUUID().replaceAll('-', '')}`;
	await withConnection(adminUrl, (sql) => sql.unsafe(`create database ${name}`));
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return url.toString();
}

export interface ConnectionEnding {
	readonly durationMs: number;
	readonly shouldStop: () => boolean;
}

// Ends every connection to the database again and again for the duration, as a restart or a
// failover of Postgres would, whatever query each one runs; stops early once told to.
export async function endConnectionsFor(
	adminUrl: string,
	databaseUrl: string,
	ending: ConnectionEnding
): Promise<void> {
	const database = new URL(databaseUrl).pathname.slice(1);
	await withConnection(adminUrl, async (sql) => {
		const until = Date.now() + ending.durationMs;
		while (Date.now() < until && !ending.shouldStop()) {
			// pg_terminate_backend ends the connection of the server process it names.
			await sql`select pg_terminate_backend(pid) from pg_stat_activity
				where datname = ${database} and pid <> pg_backend_pid()`;
			await sleep(END_INTERVAL_MS);
		}
	});
}

// Refuses every new connection to the database and ends those open, as a database that is down
// would, until the function it gives lets them in again.
export async function refuseConnections(
	adminUrl: string,
	databaseUrl: string
): Promise<() => Promise<void>> {
	const database = new URL(databaseUrl).pathname.slice(1);
	await withConnection(adminUrl, async (sql) => {
		await sql`alter database ${sql(database)} with allow_connections false`;
		await sql`select pg_terminate_backend(pid) from pg_stat_activity
			where datname = ${database} and pid <> pg_backend_pid()`;
	});
	return async () => {
		await withConnection(adminUrl, async (sql) => {
			await sql`alter database ${sql(database)} with allow_connections true`;
		});
	};
}

// Runs the work while the database's role, which bears its name, reads no column of the links but
// the ones given: the database itself refuses whatever else a query asks of them, as a token.
export async function withOnlyLinkColumnsReadable<T>(
	adminUrl: string,
	databaseName: string,
	columns: readonly string[],
	work: () => Promise<T>
): Promise<T> {
	const url = new URL(adminUrl);
	url.pathname = `/${databaseName}`;
	return withConnection(url.toString(), async (sql) => {
		await sql`revoke select on links from ${sql(databaseName)}`;
		await sql`grant select (${sql([...columns])}) on links to ${sql(databaseName)}`;
		try {
			return await work();
		} finally {
			await sql`grant select on links to ${sql(databaseName)}`;
		}
	});
}

// Every row of every table of the database, as text: what a dump of it would hand out.
export async function dumpDatabase(url: string): Promise<string> {
	return withConnection(url, async (sql) => {
		const tables = await sql<{ name: string }[]>`
			select table_schema || '.' || table_name as name from information_schema.tables
			where table_schema not in ('pg_catalog', 'information_schema')`;
		const dumps = [];
		for (const { name } of tables) {
			const [schema = '', table = ''] = name.split('.');
			const rows = await sql`select * from ${sql(schema)}.${sql(table)}`;
			dumps.push(`${name}\n${JSON.stringify(rows)}`);
		}
		return dumps.join('\n');
	});
}

// Puts a send back in flight, as a process leaves it when it stops, or meets an error, before
// Teams' answer is recorded: no interface of the bridge's brings an entry there on demand.
export async function leaveSendInFlight(url: string, eventId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`update send_queue set state = 'sending' where event_id = ${eventId}`;
	});
}

// A send's state in the send queue, or null when the queue holds no entry for the event.
export async function fetchSendState(url: string, eventId: string): Promise<string | null> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ state: string }[]>`
			select state from send_queue where event_id = ${eventId}
		`;
		return row?.state ?? null;
	});
}

// Whom each notice of the homeserver outbox in the room speaks to, with the state of its call,
// oldest first: a Matrix user id, or null for the whole room.
export async function fetchNoticeAudiences(
	url: string,
	roomId: string
): Promise<{ state: string; noticeFor: string | null }[]> {
	return withConnection(url, async (sql) => {
		return sql<{ state: string; noticeFor: string | null }[]>`
			select state, notice_for as "noticeFor" from homeserver_outbox
			where kind = 'notice' and room_id = ${roomId} order by id
		`;
	});
}

// Queues a notice in the homeserver outbox of a database that dates from before the notices said
// whom they speak to, as the build of the time did: with the columns it had, none of which names a
// person. The notice is the JSON a bridge keeps of it.
export async function queueNoticeBeforeAudiences(
	url: string,
	roomId: string,
	notice: object
): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into homeserver_outbox (kind, room_id, notice)
			values ('notice', ${roomId}, ${JSON.stringify(notice)}::jsonb)
		`;
	});
}

// Keeps the language a person last had at the Twake Chat server, as the bridge does once it asked:
// the one it writes to them in while the server tells it nothing. None is the answer that they chose
// none of the seven.
export async function saveKnownLanguage(
	url: string,
	matrixUserId: string,
	language: string | null
): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into person_languages (matrix_user_id, language) values (${matrixUserId}, ${language})
			on conflict (matrix_user_id) do update set language = excluded.language
		`;
	});
}

// The languages the bridge keeps for a person: none, as long as it never kept one, or once it
// forgot it, and otherwise one, which is null when they chose none of the seven.
export async function fetchKnownLanguages(
	url: string,
	matrixUserId: string
): Promise<(string | null)[]> {
	return withConnection(url, async (sql) => {
		const rows = await sql<{ language: string | null }[]>`
			select language from person_languages where matrix_user_id = ${matrixUserId}
		`;
		return rows.map(({ language }) => language);
	});
}

// How many file URLs the store holds for the event.
export async function countFileUrls(url: string, eventId: string): Promise<number> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from file_urls where event_id = ${eventId}
		`;
		return row?.count ?? 0;
	});
}

export interface FileUrlRecord {
	readonly secret: string;
	readonly eventId: string;
	readonly roomId: string;
	readonly contentUri: string;
	readonly expiresAt: Date;
}

// Stores a file URL as the bridge stores the one it makes, a SHA-256 hash of its secret in
// base64url, for the tests of a bridge that makes none.
export async function saveFileUrlRecord(url: string, record: FileUrlRecord): Promise<void> {
	const secretHash = createHash('sha256').update(record.secret, 'utf8').digest('base64url');
	await withConnection(url, async (sql) => {
		await sql`
			insert into file_urls (secret_hash, event_id, room_id, content_uri, expires_at)
			values (${secretHash}, ${record.eventId}, ${record.roomId}, ${record.contentUri},
				${record.expiresAt})
		`;
	});
}

// A period of a link, as the bridge keeps it for the platform's statements.
export interface StoredLinkPeriod {
	readonly id: string;
	readonly linkId: string;
	readonly tenantId: string;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

// The periods of the internal user's links, the oldest first.
export async function fetchLinkPeriods(
	url: string,
	matrixUserId: string
): Promise<StoredLinkPeriod[]> {
	return withConnection(url, async (sql) => [
		...(await sql<StoredLinkPeriod[]>`
			select id, link_id as "linkId", tenant_id as "tenantId", started_at as "startedAt",
				ended_at as "endedAt"
			from link_periods where matrix_user_id = ${matrixUserId} order by started_at
		`)
	]);
}

// A link as a build before the link periods saved it, which the migrations' tests start from.
export interface OlderLink {
	readonly matrixUserId: string;
	readonly tenantId: string;
	readonly teamsUserId: string;
	readonly linkedAt: Date;
}

// The link is sealed under the encryption key of the bridge, which does not start on another's.
export async function saveOlderLink(
	url: string,
	link: OlderLink,
	encryptionKey: string
): Promise<string> {
	const { keyId } = makeSecretBox(Buffer.from(encryptionKey, 'base64'));
	return withConnection(url, async (sql) => {
		const [saved] = await sql<{ id: string }[]>`
			insert into links (matrix_user_id, tenant_id, kind, teams_user_id, refresh_token, key_id,
				room_id, linked_at)
			values (${link.matrixUserId}, ${link.tenantId}, 'guest', ${link.teamsUserId}, 'sealed',
				${keyId}, '!direct:localhost', ${link.linkedAt})
			returning id
		`;
		if (saved === undefined) throw new Error('The link was not saved');
		return saved.id;
	});
}

// A pairing as a build of the notification service before its tenant registry stored it, and the
// activity notification of a new message that waits for its Teams user: neither names a home tenant.
export interface OlderPairing {
	readonly pushkey: string;
	readonly matrixUserId: string;
	readonly teamsUserId: string;
	readonly eventId: string;
	readonly roomId: string;
	readonly senderName: string;
}

export async function saveOlderPairing(url: string, pairing: OlderPairing): Promise<void> {
	const pushkeyHash = createHash('sha256').update(pairing.pushkey, 'utf8').digest('base64url');
	await withConnection(url, async (sql) => {
		await sql`
			with saved as (
				insert into notification_service.pairings (matrix_user_id, teams_user_id, pushkey_hash)
				values (${pairing.matrixUserId}, ${pairing.teamsUserId}, ${pushkeyHash})
				returning id, teams_user_id
			)
			insert into notification_service.activity_notifications (teams_user_id, event_id,
				pairing_id, kind, room_id, sender_name)
			select teams_user_id, ${pairing.eventId}, id, 'message', ${pairing.roomId},
				${pairing.senderName}
			from saved
		`;
	});
}

// Makes every sign-in code that the notification service holds older by the minutes.
export async function ageSignInCodes(url: string, minutes: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update notification_service.sign_in_codes
			set made_at = made_at - make_interval(mins => ${minutes})
		`;
	});
}

// How many sign-in codes the notification service holds.
export async function countSignInCodes(url: string): Promise<number> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from notification_service.sign_in_codes
		`;
		return row?.count ?? 0;
	});
}

// Makes the notification service's pairings older by the days: when each was made, and when a push
// last came for it.
export async function agePairings(url: string, days: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update notification_service.pairings
			set paired_at = paired_at - make_interval(days => ${days}),
				last_pushed_at = last_pushed_at - make_interval(days => ${days})
		`;
	});
}

// Takes a home tenant out of the notification service's registry, as its command does, while the
// work goes: the removal ends once a query of the work waits for it.
export async function removeTenantDuring<T>(
	url: string,
	tenantId: string,
	work: () => Promise<T>
): Promise<T> {
	return changeDuring(
		url,
		(tx) => tx`delete from notification_service.tenants where id = ${tenantId}`,
		work
	);
}

// Erases the pairings of a Teams user, as the notification service does when they end, while the
// work goes: the end commits once a query of the work waits for it.
export async function endPairingsDuring<T>(
	url: string,
	teamsUserId: string,
	work: () => Promise<T>
): Promise<T> {
	return changeDuring(
		url,
		(tx) => tx`delete from notification_service.pairings where teams_user_id = ${teamsUserId}`,
		work
	);
}

async function changeDuring<T>(
	url: string,
	change: (tx: TransactionSql) => Promise<unknown>,
	work: () => Promise<T>
): Promise<T> {
	return withConnection(url, async (sql) => {
		const { done } = await sql.begin(async (tx) => {
			await change(tx);
			// In an object, lest the transaction wait for the work, which waits for its end.
			const started = { done: work() };
			await waitForWaitingQueries(url, 1);
			return started;
		});
		return done;
	});
}

export interface PushedEvent {
	readonly tenantId: string;
	readonly teamsUserId: string;
	readonly eventId: string;
}

// Keeps a push of the event from ending while the works go, each started once a query of the one
// before it waits: another transaction stores the event's activity notification first, and gives up
// once a query of the last one waits too.
export async function holdPushDuring<T>(
	url: string,
	{ tenantId, teamsUserId, eventId }: PushedEvent,
	works: readonly (() => Promise<T>)[]
): Promise<T[]> {
	return withConnection(url, async (sql) => {
		await sql`begin`;
		await sql`
			insert into notification_service.activity_notifications (tenant_id, teams_user_id, event_id,
				pairing_id, kind, room_id, sender_name)
			values (${tenantId}, ${teamsUserId}, ${eventId}, gen_random_uuid(), 'message', 'held', 'held')
		`;
		const started: Promise<T>[] = [];
		for (const work of works) {
			started.push(work());
			await waitForWaitingQueries(url, started.length);
		}
		await sql`rollback`;
		return Promise.all(started);
	});
}

// Waits until that many queries of other connections to the database wait for a lock.
async function waitForWaitingQueries(url: string, expected: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await waitUntil(async () => {
			const [row] = await sql<{ waiting: number }[]>`
				select count(*)::int as waiting from pg_stat_activity
				where datname = current_database() and wait_event_type = 'Lock'
			`;
			return (row?.waiting ?? 0) >= expected;
		}, `${expected} of the work's queries to wait for a lock`);
	});
}

// A chat request as a build before group chats saved it, which waits a day so that the worker the
// next build runs leaves it alone: the migrations' tests start from it.
export interface OlderChatRequest {
	readonly linkId: string;
	readonly matrixUserId: string;
	readonly roomId: string;
	readonly email: string;
}

export async function saveOlderChatRequest(url: string, request: OlderChatRequest): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into chat_requests (matrix_user_id, room_id, link_id, email, next_attempt_at)
			values (${request.matrixUserId}, ${request.roomId}, ${request.linkId}, ${request.email},
				now() + interval '1 day')
		`;
	});
}

// What a chat request holds: its addresses, and the id of the group chat Teams opened for it.
export interface StoredChatRequest {
	readonly emails: string[];
	readonly teamsChatId: string | null;
}

export async function fetchChatRequests(
	url: string,
	matrixUserId: string
): Promise<StoredChatRequest[]> {
	return withConnection(url, async (sql) => [
		...(await sql<StoredChatRequest[]>`
			select emails, teams_chat_id as "teamsChatId" from chat_requests
			where matrix_user_id = ${matrixUserId}
		`)
	]);
}

// A link as the bridge's database holds one: made, or broken since a time. For what reads links
// where none can be made, as the platform's read of an allowlist's links and the console's journeys:
// a link is made by an internal user who signs in at Microsoft from the sign-in URL that the bridge
// bot gave them in Twake Chat, which neither has. Its refresh token is no token the bridge opens.
export interface SeededLink {
	readonly matrixUserId: string;
	readonly tenantId: string;
	// The account the link is with: a licensed one in the home tenant, a guest one in a partner's.
	readonly kind: LinkKind;
	readonly teamsUserId: string;
	readonly brokenAt: Date | null;
	// The address the bridge read of the account; none for a link made before the bridge kept it.
	readonly accountEmail?: string;
}

// Writes a link sealed under the key of this id: a bridge refuses to start with a link that another
// key than its own sealed, unless the link is broken.
export async function saveLink(
	adminUrl: string,
	databaseName: string,
	link: SeededLink,
	keyId: string
): Promise<void> {
	const url = new URL(adminUrl);
	url.pathname = `/${databaseName}`;
	await withConnection(url.toString(), async (sql) => {
		await sql`
			insert into links (matrix_user_id, tenant_id, kind, teams_user_id, refresh_token, key_id,
				room_id, broken_at, account_email)
			values (${link.matrixUserId}, ${link.tenantId}, ${link.kind}, ${link.teamsUserId}, 'sealed',
				${keyId}, '!direct:localhost', ${link.brokenAt}, ${link.accountEmail ?? null})
		`;
	});
}

// Takes away the links the bridge's database holds of the internal user.
export async function deleteLinks(
	adminUrl: string,
	databaseName: string,
	matrixUserId: string
): Promise<void> {
	const url = new URL(adminUrl);
	url.pathname = `/${databaseName}`;
	await withConnection(url.toString(), async (sql) => {
		await sql`delete from links where matrix_user_id = ${matrixUserId}`;
	});
}

// Puts the platform's bridge in a state that its steps hold for a while, as a deletion does between
// its first step and its last, which no interface of the platform keeps held for a read to see.
export async function setBridgeState(
	platformUrl: string,
	bridgeId: string,
	state: 'creating' | 'deleting'
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`update platform.bridges set state = ${state} where id = ${bridgeId}`;
	});
}

// A bridge's secrets as the platform's database keeps them, and the id of the key that sealed them.
export interface SealedSecrets {
	readonly id: string;
	readonly secrets: string;
	readonly keyId: string;
}

export async function readSealedSecrets(platformUrl: string): Promise<readonly SealedSecrets[]> {
	return withConnection(
		platformUrl,
		async (sql) =>
			sql<SealedSecrets[]>`
				select id, secrets, secrets_key_id as "keyId" from platform.bridges order by created_at
			`
	);
}

// Writes a link where a bridge of the platform keeps its own, under the id of the key that the
// platform gives the bridge, which then starts again with it.
export async function saveBridgeLink(
	platform: { readonly databaseUrl: string; readonly secretKey: string },
	adminUrl: string,
	bridgeId: string,
	link: SeededLink
): Promise<void> {
	const sealed = (await readSealedSecrets(platform.databaseUrl)).find(({ id }) => id === bridgeId);
	if (sealed === undefined) throw new Error(`The platform holds no bridge ${bridgeId}`);
	const { tokenEncryptionKey } = openSecrets(
		{ secretBox: makeSecretBox(Buffer.from(platform.secretKey, 'base64')) },
		{ id: bridgeId, secrets: sealed.secrets, secretsKeyId: sealed.keyId }
	);
	const { keyId } = makeSecretBox(Buffer.from(tokenEncryptionKey, 'base64'));
	await saveLink(adminUrl, `teamsconnect_${bridgeId}`, link, keyId);
}

// Puts a bridge's secrets back as they were read, which nothing in the platform does.
export async function writeSealedSecrets(
	platformUrl: string,
	{ id, secrets, keyId }: SealedSecrets
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			update platform.bridges set secrets = ${secrets}, secrets_key_id = ${keyId} where id = ${id}
		`;
	});
}

// Records how a session of the platform left a tenant of a bridge, as the session does, with the steps it
// left and why where a test says them: the progress that the page of the session keeps is then written
// too, with no step done, since a test of the answers needs no more.
export async function saveTenantSetup(
	platformUrl: string,
	bridgeId: string,
	tenantId: string,
	setup: {
		readonly state: 'done' | 'incomplete';
		readonly failedStep: string | null;
		readonly left?: readonly { readonly step: string; readonly reason: string }[];
		// The optional permissions that the grant held when the session read it, as the platform's words.
		readonly optionalConsents?: readonly string[];
	}
): Promise<void> {
	const optionalConsents = [...(setup.optionalConsents ?? [])];
	const progress =
		setup.left === undefined
			? null
			: JSON.stringify({
					organization: 'organization.example.com',
					role: 'partner',
					tenantName: 'A tenant',
					kind: 'connect',
					bridgeProgress: 'restarting',
					plan: ['application', 'grant', 'invitation', 'assignment', 'requirement', 'cleanup'],
					done: [],
					left: setup.left,
					running: null,
					named: 0,
					invited: 0,
					assigned: 0,
					people: [],
					refusal: null,
					interrupted: false,
					removed: false,
					finishUrl: null
				});
	await withConnection(platformUrl, async (sql) => {
		await sql`insert into platform.tenant_setups (bridge_id, tenant_id, state, failed_step, progress, optional_consents) values (${bridgeId}, ${tenantId}, ${setup.state}, ${setup.failedStep}, ${progress}::jsonb, ${optionalConsents}::text[])`;
	});
}

// Saves an agreement that an organization admin accepted in Twake Pro on 2026-01-02, on a text that the
// platform may no longer have, as a build of that time did.
export async function saveOnlineAgreement(
	platformUrl: string,
	bridgeId: string,
	accepted: { readonly version: string; readonly text: unknown; readonly email: string }
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`insert into platform.agreements (bridge_id, form, version, language, text, position, accepted_at, author_kind, author_application, author_role, author_email) values (${bridgeId}, 'online', ${accepted.version}, 'en', ${JSON.stringify(accepted.text)}::jsonb, 'Head of IT', '2026-01-02T09:00:00Z', 'person', 'twake-pro', 'organization-admin', ${accepted.email})`;
	});
}

// Leaves a tenant's setup as a session that started this long ago and never wrote its end does: no end
// and an old start, which no turn is running behind.
export async function leaveSetupRunning(
	platformUrl: string,
	bridgeId: string,
	tenantId: string,
	startedHoursAgo: number
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`update platform.tenant_setups set started_at = now() - make_interval(hours => ${startedHoursAgo}), ended_at = null where bridge_id = ${bridgeId} and tenant_id = ${tenantId}::uuid`;
	});
}

// Leaves a tenant's setup as a session does at the end of its last step, when the cleanup is done and
// its end is not written yet: it started a moment ago and has no end.
export async function leaveSetupAtItsCleanup(
	platformUrl: string,
	bridgeId: string,
	tenantId: string
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`update platform.tenant_setups set started_at = now(), ended_at = null, progress = jsonb_set(progress, '{done}', '["application","grant","invitation","assignment","requirement","cleanup"]'::jsonb) where bridge_id = ${bridgeId} and tenant_id = ${tenantId}::uuid`;
	});
}

// Writes the end of a tenant's setup by hand, as a session's turn does.
export async function endSetupByHand(
	platformUrl: string,
	bridgeId: string,
	tenantId: string
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`update platform.tenant_setups set ended_at = now() where bridge_id = ${bridgeId} and tenant_id = ${tenantId}::uuid`;
	});
}

// Forgets how a session left a tenant, which is then set up by hand again.
export async function removeTenantSetup(
	platformUrl: string,
	bridgeId: string,
	tenantId: string
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`delete from platform.tenant_setups where bridge_id = ${bridgeId} and tenant_id = ${tenantId}::uuid`;
	});
}

// How an account that a session recorded stands: whether the session made it, whether it holds the
// assignment, and the object id that Microsoft gave it, which a person has one of for each address.
export interface SavedAccountOptions {
	readonly isCreated?: boolean;
	readonly isAssigned?: boolean;
	readonly accountId?: string;
}

// Records, as a session does, that a person's account in a tenant is assigned to the LINAGORA app, or
// is not any more, as the options say.
export async function saveAssignedAccount(
	platformUrl: string,
	bridgeId: string,
	tenantId: string,
	person: { readonly matrixUserId: string; readonly address: string },
	{ isCreated = false, isAssigned = true, accountId }: SavedAccountOptions = {}
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`insert into platform.tenant_accounts (bridge_id, tenant_id, account_id, matrix_user_id, address, created_by_setup, assigned_at) values (${bridgeId}, ${tenantId}::uuid, ${accountId ?? `account-${person.matrixUserId}`}, ${person.matrixUserId}, ${person.address.toLowerCase()}, ${isCreated}, ${isAssigned ? sql`now()` : null})`;
	});
}

// Forgets an account that a session recorded, as the deletion of the account does.
export async function removeSavedAccount(
	platformUrl: string,
	bridgeId: string,
	tenantId: string,
	accountId: string
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`delete from platform.tenant_accounts where bridge_id = ${bridgeId} and tenant_id = ${tenantId}::uuid and account_id = ${accountId}`;
	});
}

// What a tenant's setups kept of the account that each person of the allowlist has in the tenant.
export interface TenantAccountRow {
	readonly matrixUserId: string;
	readonly address: string;
	readonly accountId: string;
	readonly createdBySetup: boolean;
	readonly isAssigned: boolean;
}

export async function readTenantAccounts(
	platformUrl: string,
	bridgeId: string
): Promise<Readonly<Record<string, readonly TenantAccountRow[]>>> {
	return withConnection(platformUrl, async (sql) => {
		const rows = await sql<
			{
				tenant_id: string;
				matrix_user_id: string;
				address: string;
				account_id: string;
				created_by_setup: boolean;
				is_assigned: boolean;
			}[]
		>`select tenant_id, matrix_user_id, address, account_id, created_by_setup, assigned_at is not null as is_assigned from platform.tenant_accounts where bridge_id = ${bridgeId} order by matrix_user_id, address`;
		const byTenant: Record<string, TenantAccountRow[]> = {};
		for (const row of rows) {
			(byTenant[row.tenant_id] ??= []).push({
				matrixUserId: row.matrix_user_id,
				address: row.address,
				accountId: row.account_id,
				createdBySetup: row.created_by_setup,
				isAssigned: row.is_assigned
			});
		}
		return byTenant;
	});
}

// The people that the setups of a bridge's tenants left, by tenant, as their progress keeps them.
export async function readSetupPeople(
	platformUrl: string,
	bridgeId: string
): Promise<Readonly<Record<string, unknown>>> {
	return withConnection(platformUrl, async (sql) => {
		const rows = await sql<
			{ tenant_id: string; people: unknown }[]
		>`select tenant_id, progress -> 'people' as people from platform.tenant_setups where bridge_id = ${bridgeId} and progress is not null`;
		return Object.fromEntries(rows.map(({ tenant_id: tenantId, people }) => [tenantId, people]));
	});
}

// The Matrix accounts of the people whose guest accounts the last session of each of a bridge's tenants
// deleted, as its progress keeps them for the trace.
export async function readSetupDeletedPeople(
	platformUrl: string,
	bridgeId: string
): Promise<Readonly<Record<string, unknown>>> {
	return withConnection(platformUrl, async (sql) => {
		const rows = await sql<
			{ tenant_id: string; deleted_people: unknown }[]
		>`select tenant_id, progress -> 'deletedPeople' as deleted_people from platform.tenant_setups where bridge_id = ${bridgeId} and progress is not null`;
		return Object.fromEntries(
			rows.map(({ tenant_id: tenantId, deleted_people: people }) => [tenantId, people])
		);
	});
}

// Gives a bridge an allowlist whose entries name a tenant that the bridge does not hold yet, as the
// entries of a bridge that held it once do: the platform saves no such entry itself.
export async function setBridgeAllowlist(
	platformUrl: string,
	bridgeId: string,
	entries: readonly { matrixUserId: string; email: string; tenants: readonly string[] }[]
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`update platform.bridges set allowlist = ${sql.json([...entries])} where id = ${bridgeId}`;
	});
}

// Saves a leg of a connection as a platform from before the cookie did, with no key of its browser.
export async function saveAttemptWithoutBrowserKey(
	platformUrl: string,
	leg: {
		readonly stateHash: string;
		readonly connectionId: string;
		readonly step: 'consent' | 'sign-in' | 'onboarding';
		readonly expiresAt: Date;
	}
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`insert into platform.connection_attempts (state_hash, connection_id, step, expires_at) values (${leg.stateHash}, ${leg.connectionId}, ${leg.step}, ${leg.expiresAt})`;
	});
}

// Leaves the bridges of these organizations as a build that kept no record of where their homeserver
// address came from left them, which no interface of the platform can make now.
export async function forgetWhereHomeserverUrlsCameFrom(
	platformUrl: string,
	organizationIds: readonly string[]
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			update platform.bridges set homeserver_url_follows_pattern = null
			where organization_id in ${sql(organizationIds)}
		`;
	});
}

// Whether the platform holds that the bridge's homeserver address is its pattern's, true for a bridge
// that follows it, false for one whose address a platform admin typed, and null when nothing tells.
export async function readFollowsPattern(
	platformUrl: string,
	bridgeId: string
): Promise<boolean | null> {
	const [row] = await withConnection(
		platformUrl,
		(sql) =>
			sql<{ follows: boolean | null }[]>`
				select homeserver_url_follows_pattern as follows from platform.bridges where id = ${bridgeId}
			`
	);
	if (row === undefined) throw new Error(`The platform holds no bridge ${bridgeId}`);
	return row.follows;
}

// A bridge to save with the columns that the build before the platform kept whether the control
// plane may hold its registrations had, in the state the test says.
export interface BridgeWithoutRegistrationMark {
	readonly id: string;
	readonly organizationId: string;
	readonly state: 'creating' | 'waiting for its home tenant' | 'running' | 'deleting' | 'deleted';
}

// Saves bridges that name no value for the column that records whether the control plane may hold
// their registrations: those of that build, in a database migrated as far as it went, and any that
// is saved after the migration with the column's default.
export async function saveBridgesWithoutRegistrationMark(
	platformUrl: string,
	bridges: readonly BridgeWithoutRegistrationMark[]
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		for (const { id, organizationId, state } of bridges) {
			await sql`
				insert into platform.bridges (id, organization_id, server_name, homeserver_url, twake_chat_url, tenants, allowlist, secrets, secrets_key_id, state)
				values (${id}, ${organizationId}, 'bridge.example.com', 'http://synapse.example.com:8008', 'https://chat.example.com', ${sql.json({ partners: [] })}, ${sql.json([])}, 'sealed', 'key', ${state})
			`;
		}
	});
}

// Whether the platform holds that the control plane may hold the bridge's registrations, which
// decides whether its deletion asks the control plane.
export async function readMayBeRegistered(platformUrl: string, bridgeId: string): Promise<boolean> {
	const [row] = await withConnection(
		platformUrl,
		(sql) =>
			sql<{ mayBeRegistered: boolean }[]>`
				select may_be_registered as "mayBeRegistered" from platform.bridges where id = ${bridgeId}
			`
	);
	if (row === undefined) throw new Error(`The platform holds no bridge ${bridgeId}`);
	return row.mayBeRegistered;
}

// Records that the last attempt through a connection URL failed, as the pages of a connection do
// when a tenant admin refuses the consent, at the time the test says, which a page gives its own.
export async function failConnection(
	platformUrl: string,
	connectionId: string,
	failure: string,
	failedAt: Date
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			update platform.connections set failure = ${failure}, failed_at = ${failedAt}
			where id = ${connectionId}
		`;
	});
}

// Records that a tenant admin used the connection URL, now or at the time the test says, as the pages of a
// connection do once the tenant is connected: no interface of the platform makes a use without
// Microsoft's own sign-in.
export async function markConnectionUsed(
	platformUrl: string,
	connectionId: string,
	tenantId: string,
	usedAt: Date = new Date()
): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			update platform.connections set used_at = ${usedAt}, tenant_id = ${tenantId}
			where id = ${connectionId}
		`;
	});
}

// The people that the platform keeps with each connection URL of a bridge, by the id of the URL, those of
// the URLs that serve no more included, which no interface of the platform tells.
export async function readExpectedPeople(
	platformUrl: string,
	bridgeId: string
): Promise<Readonly<Record<string, unknown>>> {
	return withConnection(platformUrl, async (sql) => {
		const rows = await sql<
			{ id: string; people: unknown }[]
		>`select id, people from platform.connections where bridge_id = ${bridgeId}`;
		return Object.fromEntries(rows.map(({ id, people }) => [id, people]));
	});
}

// Makes Postgres refuse that a session starts its steps in a tenant, and gives what lifts the refusal: the
// tenant is saved, and what follows is not, as when the platform stops between the two.
export async function refuseSetupStarts(platformUrl: string): Promise<() => Promise<void>> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			create function platform.refuse_setup_start() returns trigger language plpgsql as $$
			begin
				if new.started_at is not null then raise exception 'refused by the test'; end if;
				return new;
			end $$
		`;
		await sql`
			create trigger refuse_setup_start before insert or update on platform.tenant_setups
			for each row execute function platform.refuse_setup_start()
		`;
	});
	return () =>
		withConnection(platformUrl, async (sql) => {
			await sql`drop trigger refuse_setup_start on platform.tenant_setups`;
			await sql`drop function platform.refuse_setup_start()`;
		});
}

// Brings the last day of a connection URL back to a minute ago, as the days that pass do: the platform
// judges the expiry from this column alone, and a test cannot wait for the lifetime of a URL that it asks
// for with the platform's usual one.
export async function expireConnection(platformUrl: string, connectionId: string): Promise<void> {
	await withConnection(platformUrl, async (sql) => {
		await sql`
			update platform.connections set expires_at = now() - interval '1 minute'
			where id = ${connectionId}
		`;
	});
}

// Makes Postgres refuse the platform's connection to a bridge's database, as when its role's
// password changed: the platform sets the password again when it starts the bridge.
export async function spoilBridgeDatabasePassword(
	adminUrl: string,
	bridgeId: string
): Promise<void> {
	await withConnection(adminUrl, async (sql) => {
		await sql.unsafe(`alter role "teamsconnect_${bridgeId}" with password 'spoiled'`);
	});
}

// An author as the platform's tables keep it, with the application and the role that the admin
// API's trace never tells, so that a test reads them where they are kept.
export interface StoredAuthor {
	readonly kind: string;
	readonly application: string | null;
	readonly role: string | null;
	readonly subject: string | null;
	readonly email: string | null;
}

export interface StoredTraceAuthor extends StoredAuthor {
	readonly action: string;
	readonly outcome: string;
}

// The author of each record of the platform's trace, the oldest first.
export async function fetchStoredTraceAuthors(platformUrl: string): Promise<StoredTraceAuthor[]> {
	return withConnection(
		platformUrl,
		(sql) =>
			sql<StoredTraceAuthor[]>`
			select action, outcome, author_kind as kind, author_application as application,
				author_role as role, author_subject as subject, author_email as email
			from platform.trace order by id
		`
	);
}

// The author a connection URL keeps, whose use is recorded under them.
export async function fetchStoredConnectionAuthor(
	platformUrl: string,
	connectionId: string
): Promise<StoredAuthor> {
	const [author] = await withConnection(
		platformUrl,
		(sql) =>
			sql<StoredAuthor[]>`
			select author_kind as kind, author_application as application, author_role as role,
				author_subject as subject, author_email as email
			from platform.connections where id = ${connectionId}
		`
	);
	if (author === undefined) throw new Error('The platform keeps no such connection');
	return author;
}

// The tables that keep an author, which each hold the same checks on it.
export type AuthorTable = 'trace' | 'connections';

// Tells which check of the table refuses the author, or null when the table keeps it. The row is
// written in a transaction that is never committed, so that the table is as it was, and a
// connection needs the bridge it is for.
export async function fetchAuthorRefusal(
	platformUrl: string,
	table: AuthorTable,
	author: StoredAuthor,
	bridgeId: string
): Promise<string | null> {
	const rolledBack = new Error('The row is not kept');
	return withConnection(platformUrl, async (sql) => {
		let refusal: string | null = null;
		try {
			await sql.begin(async (transaction) => {
				if (table === 'trace') {
					await transaction`
						insert into platform.trace
							(author_kind, author_application, author_role, author_subject, author_email,
							 action, targets, outcome)
						values
							(${author.kind}, ${author.application}, ${author.role}, ${author.subject},
							 ${author.email}, 'bridge.create', ${transaction.json([])}, 'done')
					`;
				} else {
					await transaction`
						insert into platform.connections
							(bridge_id, role, token_hash, expires_at, author_kind, author_application,
							 author_role, author_subject, author_email)
						values
							(${bridgeId}, 'partner', ${randomUUID()}, ${new Date(Date.now() + 3_600_000)},
							 ${author.kind}, ${author.application}, ${author.role}, ${author.subject},
							 ${author.email})
					`;
				}
				throw rolledBack;
			});
		} catch (error: unknown) {
			if (error instanceof postgres.PostgresError) {
				refusal = error.constraint_name ?? error.message;
			} else if (error !== rolledBack) {
				throw error;
			}
		}
		return refusal;
	});
}

// A record as the trace kept it before it kept the application and the role: written with the
// columns of the build before, which the next migration leaves as they are.
export interface EarlierTraceRecord {
	readonly author: { readonly kind: 'command-line' } | EarlierPerson;
	readonly organizationId: string;
	readonly action: string;
	readonly outcome: string;
}

export interface EarlierPerson {
	readonly kind: 'person';
	readonly subject: string;
	readonly email: string;
}

export async function saveEarlierTraceRecord(
	platformUrl: string,
	record: EarlierTraceRecord
): Promise<void> {
	const { author } = record;
	await withConnection(platformUrl, async (sql) => {
		await sql`
			insert into platform.trace
				(author_kind, author_subject, author_email, organization_id, action, targets, outcome)
			values
				(${author.kind}, ${author.kind === 'person' ? author.subject : null},
				 ${author.kind === 'person' ? author.email : null}, ${record.organizationId},
				 ${record.action}, ${sql.json([])}, ${record.outcome})
		`;
	});
}

// A connection URL that a person asked for before the trace kept the application and the role. The
// token is the one in the URL: the platform keeps its hash.
export async function saveEarlierConnection(
	platformUrl: string,
	values: { readonly bridgeId: string; readonly token: string; readonly person: EarlierPerson }
): Promise<string> {
	const [saved] = await withConnection(
		platformUrl,
		(sql) =>
			sql<{ id: string }[]>`
			insert into platform.connections
				(bridge_id, role, token_hash, expires_at, author_kind, author_subject, author_email)
			values
				(${values.bridgeId}, 'partner', ${createHash('sha256').update(values.token, 'utf8').digest('base64url')},
				 ${new Date(Date.now() + 3_600_000)}, 'person', ${values.person.subject},
				 ${values.person.email})
			returning id
		`
	);
	if (saved === undefined) throw new Error('The connection was not saved');
	return saved.id;
}

// The id of the Teams account's link, which the bridge's logs carry, or null without one.
export async function fetchLinkId(url: string, teamsUserId: string): Promise<string | null> {
	return withConnection(url, async (sql) => {
		const [link] = await sql<{ id: string }[]>`
			select id from links where teams_user_id = ${teamsUserId}
		`;
		return link?.id ?? null;
	});
}

// Takes away the address the bridge read of the link's account, as for a link made before the bridge
// kept it.
export async function forgetAccountEmail(url: string, teamsUserId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`update links set account_email = null where teams_user_id = ${teamsUserId}`;
	});
}

// The advisory lock under which the inbox worker runs each of its passes, copied from
// src/modules/inbox/worker.ts: the harness imports only types from src. The test of the wait for
// the pass to end, in broken-link.test.ts, fails once this key drifts from the worker's.
const INBOX_LOCK = 'twake-teams-connect:inbox-worker';

// Whether a pass of the inbox worker runs now: the pass holds its lock, which this reads without
// taking it. A pass keeps the access token it refreshed for a link until it ends, and a lock key is
// the two halves, classid and objid, of the bigint the lock was asked with.
export async function isInboxPassRunning(url: string): Promise<boolean> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ running: boolean }[]>`
			select exists (
				select 1 from pg_locks
				where locktype = 'advisory' and granted and objsubid = 1
					and database = (select oid from pg_database where datname = current_database())
					and ((classid::bigint << 32) | objid::bigint) = hashtextextended(${INBOX_LOCK}, 0)
			) as running
		`;
		return row?.running === true;
	});
}

// The advisory lock under which the chat request worker, the member change worker and the room
// review worker take their passes, copied from src/modules/chat-request/worker.ts as the inbox's is.
// A test that holds the reviews back checks that one still waits once the message it tests came,
// which fails once this key drifts from the workers'.
const CHAT_REQUEST_LOCK = 'twake-teams-connect:chat-request-worker';

// Runs the work while the room review worker takes no pass, as a bridge whose worker is busy: the
// test holds the lock, which the chat request, add request and member change workers share, after
// the pass that runs now, and its connection, which holds the lock, ends with the work, whatever its
// outcome.
export async function withRoomReviewsHeld<T>(url: string, work: () => Promise<T>): Promise<T> {
	return withConnection(url, async (sql) => {
		await sql`select pg_advisory_lock(hashtextextended(${CHAT_REQUEST_LOCK}, 0))`;
		return work();
	});
}

// What the inbox keeps of a Teams message's notification: where it stands, and the runs counted
// for it.
export interface InboxEntryRow {
	readonly state: string;
	readonly attempts: number;
	readonly interruptedRuns: number;
}

export async function fetchInboxEntries(url: string, messageId: string): Promise<InboxEntryRow[]> {
	return withConnection(url, async (sql) => {
		const rows = await sql<{ state: string; attempts: number; interrupted_runs?: number }[]>`
			select * from inbox where kind = 'notification' and message_id = ${messageId} order by id
		`;
		return rows.map((row) => ({
			state: row.state,
			attempts: row.attempts,
			interruptedRuns: row.interrupted_runs ?? 0
		}));
	});
}

// The advisory lock under which the refreshes of one link take turns, copied from
// src/modules/link/access.ts as the inbox's is. A test that holds a link's turn fails once this key
// drifts from the bridge's.
function makeLinkLockName(linkId: string): string {
	return `twake-teams-connect:link:${linkId}`;
}

// Runs the work while the test holds a link's turn to refresh its access, as a refresh in progress
// does: whatever of the bridge needs a new access token for the link waits for it, before any call
// to Microsoft, and the connection, which holds the lock, ends with the work, whatever its outcome.
export async function withLinkHeld<T>(
	url: string,
	linkId: string,
	work: () => Promise<T>
): Promise<T> {
	const name = makeLinkLockName(linkId);
	return withConnection(url, async (sql) => {
		await sql`select pg_advisory_lock(hashtextextended(${name}, 0))`;
		return work();
	});
}

// How many reviews of the chat's portal room wait to be made.
export async function fetchRoomReviewCount(url: string, chatId: string): Promise<number> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from room_reviews where teams_chat_id = ${chatId}
		`;
		return row?.count ?? 0;
	});
}

// Moves the last renewal of the Teams account's subscription back by the hours, as a bridge stopped
// that long would have left it.
export async function ageSubscriptionRenewal(
	url: string,
	teamsUserId: string,
	hours: number
): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update subscriptions set renewed_at = now() - make_interval(hours => ${hours})
			where link_id in (select id from links where teams_user_id = ${teamsUserId})
		`;
	});
}

// Moves the cursor of the Teams account's catch-up to now, as a catch-up that read the link's
// chats a moment ago leaves it: the messages modified before then are left to the inbox.
export async function moveCatchUpCursorToNow(url: string, teamsUserId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update catch_ups set cursor = now()
			where link_id in (select id from links where teams_user_id = ${teamsUserId})
		`;
	});
}

// Takes the direct chat out of the bridge bot's records, as they were before it read each chat's
// encryption (#271): an encrypted chat with no check that opens another for its user.
export async function forgetBotDirectChat(url: string, roomId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`delete from bot_direct_chats where room_id = ${roomId}`;
	});
}

// Takes the portal room, and what the bridge keeps of it, out of its database, as a restore from a
// backup older than the room leaves it.
export async function forgetPortalRoom(url: string, roomId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`delete from portal_rooms where room_id = ${roomId}`;
	});
}

// Migrates the database as far as the build whose last migration bears the tag: the rows a test
// then writes are those that build would have left for the next migrations.
export async function migrateUpTo(
	url: string,
	lastTag: string,
	migrations: Migrations = BRIDGE_MIGRATIONS
): Promise<void> {
	const journal = migrationJournal.parse(
		JSON.parse(await readFile(join(migrations.folder, 'meta', '_journal.json'), 'utf8'))
	);
	const last = journal.entries.findIndex(({ tag }) => tag === lastTag);
	if (last === -1) throw new Error(`No migration bears the tag ${lastTag}`);
	const entries = journal.entries.slice(0, last + 1);
	const folder = await mkdtemp(join(tmpdir(), 'ttc-migrations-'));
	try {
		await mkdir(join(folder, 'meta'));
		await writeFile(join(folder, 'meta', '_journal.json'), JSON.stringify({ ...journal, entries }));
		for (const { tag } of entries) {
			await copyFile(join(migrations.folder, `${tag}.sql`), join(folder, `${tag}.sql`));
		}
		await applyMigrations(url, folder, migrations);
	} finally {
		await rm(folder, { recursive: true, force: true });
	}
}

// Migrates the database as far as this build goes, as the bridge does when it starts.
export async function migrateFully(
	url: string,
	migrations: Migrations = BRIDGE_MIGRATIONS
): Promise<void> {
	await applyMigrations(url, migrations.folder, migrations);
}

async function applyMigrations(url: string, folder: string, migrations: Migrations): Promise<void> {
	await withConnection(url, (sql) =>
		migrate(drizzle(sql), {
			migrationsFolder: folder,
			...(migrations.table === undefined ? {} : { migrationsTable: migrations.table })
		})
	);
}

// A service's migration history: the migrations its journal lists, and those its table records as
// applied, each by the time drizzle-kit wrote it. Only drizzle's own tables are read.
export interface MigrationHistoryState {
	readonly listed: readonly number[];
	readonly applied: readonly number[];
}

export async function readMigrationHistory(
	url: string,
	folder: string,
	table: string
): Promise<MigrationHistoryState> {
	const journal = migrationJournal.parse(
		JSON.parse(await readFile(join(ROOT, folder, 'meta', '_journal.json'), 'utf8'))
	);
	const rows = await withConnection(
		url,
		(sql) =>
			sql<{ createdAt: string }[]>`
				select created_at as "createdAt" from drizzle.${sql(table)} order by created_at
			`
	);
	return {
		listed: journal.entries.map(({ when }) => when),
		applied: rows.map(({ createdAt }) => Number(createdAt))
	};
}

// A 1:1's portal room, recorded as a bridge of the build before the opening notice records one,
// with the columns it knows of.
export async function savePortalRoom(
	url: string,
	teamsChatId: string,
	roomId: string
): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into portal_rooms (teams_chat_id, room_id, chat_type)
			values (${teamsChatId}, ${roomId}, 'oneOnOne')
		`;
	});
}

// An invite waiting in a group's member changes as a build before the add command saved it, with
// the columns it knows of, which waits a day so that the worker the next build runs leaves it alone:
// the migrations' tests start from it. Its chat's room must be recorded first.
export interface OlderMemberChange {
	readonly eventId: string;
	readonly teamsChatId: string;
	readonly roomId: string;
	readonly matrixUserId: string;
	readonly target: string;
}

export async function saveOlderMemberChange(url: string, change: OlderMemberChange): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into member_changes
				(event_id, kind, room_id, teams_chat_id, matrix_user_id, target, next_attempt_at)
			values (${change.eventId}, 'addition', ${change.roomId}, ${change.teamsChatId},
				${change.matrixUserId}, ${change.target}, now() + interval '1 day')
		`;
	});
}

// What the member changes hold of each change: who it names, a Matrix user or an address.
export interface StoredMemberChange {
	readonly eventId: string;
	readonly target: string | null;
	readonly email: string | null;
	readonly answerRoomId: string | null;
}

export async function fetchMemberChanges(url: string): Promise<StoredMemberChange[]> {
	return withConnection(url, async (sql) => [
		...(await sql<StoredMemberChange[]>`
			select event_id as "eventId", target, email, answer_room_id as "answerRoomId"
			from member_changes order by position
		`)
	]);
}

// The events of the reactions the bridge set in Teams for internal users and still records, which
// taking one back, in Teams or in Twake Chat, makes it forget.
export async function fetchSentReactionEvents(url: string): Promise<string[]> {
	return withConnection(url, async (sql) => {
		const rows = await sql<{ eventId: string }[]>`
			select event_id as "eventId" from sent_reactions order by sent_at
		`;
		return rows.map(({ eventId }) => eventId);
	});
}

// A reaction the portal room shows as Teams', as the bridge records one it showed from Teams: who
// set it, a digest of its key, and its event.
export async function saveRelayedReaction(
	url: string,
	reaction: {
		readonly teamsChatId: string;
		readonly teamsMessageId: string;
		readonly teamsUserId: string;
		readonly reactionKey: string;
		readonly eventId: string;
	}
): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			insert into relayed_reactions
				(teams_chat_id, teams_message_id, teams_user_id, reaction_key, event_id)
			values (${reaction.teamsChatId}, ${reaction.teamsMessageId}, ${reaction.teamsUserId},
				${reaction.reactionKey}, ${reaction.eventId})
			on conflict do nothing
		`;
	});
}

// A 1:1's portal room as a bridge of the build before #40 recorded it: without the Teams user whose
// ghost created it, which the bridge then reads the room's events without.
export async function forgetPortalRoomGhost(url: string, roomId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`update portal_rooms set teams_user_id = null where room_id = ${roomId}`;
	});
}

// Whether the chat's portal room, which the test recorded, waits for its opening notice: the bridge
// would post one before the room's next message.
export async function isOpeningNoticeDue(url: string, teamsChatId: string): Promise<boolean> {
	return withConnection(url, async (sql) => {
		const [room] = await sql<{ due: boolean }[]>`
			select opening_notice_settled_at is null as due from portal_rooms
			where teams_chat_id = ${teamsChatId}
		`;
		if (room === undefined) throw new Error('No portal room for the chat');
		return room.due;
	});
}

// Takes the time forward for the question the bridge bot asked in the direct chat, as the clock
// does: no interface of the bridge brings fifteen minutes by.
export async function ageAddQuestion(url: string, roomId: string, minutes: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update add_questions set asked_at = asked_at - make_interval(mins => ${minutes})
			where room_id = ${roomId}
		`;
	});
}

// The same for the offer to reopen chats that the bridge bot made in the direct chat.
export async function ageReopenOffer(url: string, roomId: string, minutes: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update reopen_offers set offered_at = offered_at - make_interval(mins => ${minutes})
			where room_id = ${roomId}
		`;
	});
}

// Whether a question waits in the direct chat in the bridge's database: one at most.
export async function countAddQuestions(url: string, roomId: string): Promise<number> {
	return withConnection(url, async (sql) => {
		const [row] = await sql<{ count: number }[]>`
			select count(*)::int as count from add_questions where room_id = ${roomId}
		`;
		return row?.count ?? 0;
	});
}

// The tables of the add command, and of the notices that answer it, whose rows hold the address
// while a request, a question, a change or a notice waits: those that hold it now, by name.
export async function findAddressHolders(url: string, address: string): Promise<string[]> {
	return withConnection(url, async (sql) => {
		const pattern = `%${address.toLowerCase()}%`;
		const holders: string[] = [];
		for (const table of ['add_requests', 'add_questions', 'member_changes', 'homeserver_outbox']) {
			const [row] = await sql<{ found: boolean }[]>`
				select exists (select 1 from ${sql(table)} as held where lower(held::text) like ${pattern})
					as found
			`;
			if (row?.found === true) holders.push(table);
		}
		return holders;
	});
}

// When the bridge opened the portal room: its group is named in the question's list by the day.
export async function fetchPortalRoomOpenedAt(url: string, roomId: string): Promise<Date> {
	return withConnection(url, async (sql) => {
		const [room] = await sql<{ createdAt: Date }[]>`
			select created_at as "createdAt" from portal_rooms where room_id = ${roomId}
		`;
		if (room === undefined) throw new Error('No portal room with this id');
		return room.createdAt;
	});
}

// The tables that hold the ids of the messages that crossed, with their chat's.
const CHAT_ID_TABLES = [
	'message_mappings',
	'relayed_images',
	'relayed_reactions',
	'sent_reactions',
	'send_queue'
] as const;

// How many entries each table holds of the messages the bridge carried, of their events, or of what
// it handled of them.
export async function countMessageIds(url: string): Promise<Record<string, number>> {
	return withConnection(url, async (sql) => {
		const counts: Record<string, number> = {};
		for (const table of [
			...CHAT_ID_TABLES,
			'inbox',
			'homeserver_outbox',
			'homeserver_transactions'
		]) {
			const [row] = await sql<
				{ count: number }[]
			>`select count(*)::int as count from ${sql(table)}`;
			counts[table] = row?.count ?? 0;
		}
		return counts;
	});
}

// How many of them are of the chat's messages.
export async function countChatIds(url: string, chatId: string): Promise<number> {
	return withConnection(url, async (sql) => {
		let total = 0;
		for (const table of CHAT_ID_TABLES) {
			const [row] = await sql<{ count: number }[]>`
				select count(*)::int as count from ${sql(table)} where teams_chat_id = ${chatId}
			`;
			total += row?.count ?? 0;
		}
		return total;
	});
}

// Makes the ids of the chat's messages older by the days, the time each message's events were redacted
// included.
export async function ageChatIds(url: string, chatId: string, days: number): Promise<void> {
	const times = [
		['message_mappings', 'relayed_at'],
		['message_mappings', 'redacted_at'],
		['relayed_images', 'handled_at'],
		['relayed_reactions', 'relayed_at'],
		['sent_reactions', 'sent_at'],
		['send_queue', 'queued_at']
	] as const;
	await withConnection(url, async (sql) => {
		for (const [table, column] of times) {
			await sql`
				update ${sql(table)} set ${sql(column)} = ${sql(column)} - make_interval(days => ${days})
				where teams_chat_id = ${chatId}
			`;
		}
	});
}

// Has the next read of what changed in the chat start so many seconds from now, as if an earlier one had
// gone as far.
export async function skipRoomChanges(url: string, chatId: string, seconds: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update portal_rooms set changes_read_until = now() + make_interval(secs => ${seconds})
			where teams_chat_id = ${chatId}
		`;
	});
}

// Has the bridge count so many bytes of the chat's images and files as copied today, so that a test
// reaches the day's bound without copying as much.
export async function setCopiedBytes(url: string, chatId: string, bytes: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update portal_rooms
			set copied_on = (now() at time zone 'utc')::date, copied_bytes = ${bytes}
			where teams_chat_id = ${chatId}
		`;
	});
}

// Ends the day of what the bridge copied of the chat: it was copied the day before.
export async function endCopyDay(url: string, chatId: string): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`
			update portal_rooms set copied_on = copied_on - 1 where teams_chat_id = ${chatId}
		`;
	});
}

// The bytes of the chat's images and files the bridge counts for the last day it copied some.
export async function fetchCopiedBytes(url: string, chatId: string): Promise<number | null> {
	return withConnection(url, async (sql) => {
		const [room] = await sql<{ bytes: number | null }[]>`
			select copied_bytes::float8 as bytes from portal_rooms where teams_chat_id = ${chatId}
		`;
		return room?.bytes ?? null;
	});
}

// Makes the notifications that the inbox holds older by the days.
export async function ageNotifications(url: string, days: number): Promise<void> {
	await withConnection(url, async (sql) => {
		await sql`update inbox set received_at = received_at - make_interval(days => ${days})`;
	});
}

async function withConnection<T>(url: string, work: (sql: Sql) => Promise<T>): Promise<T> {
	const sql = postgres(url, { max: 1, onnotice: () => undefined });
	try {
		return await work(sql);
	} finally {
		await sql.end();
	}
}

async function canQuery(url: string): Promise<boolean> {
	const sql = postgres(url, { max: 1, connect_timeout: 2, onnotice: () => undefined });
	try {
		await sql`select 1`;
		return true;
	} catch {
		return false;
	} finally {
		await sql.end({ timeout: 1 });
	}
}
