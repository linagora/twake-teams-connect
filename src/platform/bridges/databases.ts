import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import postgres from 'postgres';

import { connectDatabase, POOL_CONNECTIONS, type DatabaseHandle } from '../../infra/db.js';
import type { BridgeRunnerDeps } from './creation.js';
import { openSecrets } from './secrets.js';
import type { BridgeRow } from './store.js';

// Postgres's own count of iterations for a SCRAM-SHA-256 verifier (scram_iterations, 4096 by
// default since Postgres 16).
const SCRAM_ITERATIONS = 4_096;

// Each bridge has a database and a role of its own on the shared Postgres, named after the bridge,
// which keeps the sponsors' data apart as their processes are (ADR 0009).
export function makeBridgeDatabaseName(bridgeId: string): string {
	return `teamsconnect_${bridgeId}`;
}

// What the platform's reads of a bridge's database cost, whatever the database holds: a few
// connections, and a time for a statement and for a lock, which Postgres enforces. The bridge's
// role owns its database, and its views, functions and settings are the bridge's to make: only
// what the platform asks for in the connection itself binds it.
const READ_CONNECTIONS = 4;
const READ_STATEMENT_TIMEOUT_MS = 30_000;
const READ_LOCK_TIMEOUT_MS = 10_000;

// The connections that a bridge's role may hold on the server at once: the pool of the bridge, and
// the platform's reads of its database. A bridge that fills them is refused its next connection,
// and takes none from the platform, the other bridges or the notification service.
const BRIDGE_CONNECTION_LIMIT = POOL_CONNECTIONS + READ_CONNECTIONS;

// Creates the bridge's role and database, or finds them, and gives the URL the bridge connects
// with: the admin's server and options, the bridge's role and database. The admin role, which has
// CREATEROLE and CREATEDB, joins the new role so that it may make it the database's owner, which
// Postgres 16 asks of a role that is not a superuser. The role's password goes to Postgres as a
// SCRAM verifier, which Postgres keeps as it is: a statement that fails, which Postgres logs,
// holds no password. The role holds a number of connections, and no other role connects to the
// database, which Postgres lets every role do until `CONNECT` is taken from `PUBLIC`: the step
// runs at each start of the bridge, so that a bridge made before has both from its next start.
export async function ensureBridgeDatabase(
	adminUrl: string,
	bridgeId: string,
	password: string
): Promise<string> {
	const name = makeBridgeDatabaseName(bridgeId);
	const sql = postgres(adminUrl, { max: 1, onnotice: () => undefined });
	try {
		const [role] = await sql`select 1 from pg_roles where rolname = ${name}`;
		const roleStatement = role === undefined ? 'create role' : 'alter role';
		const verifier = makeScramVerifier(password);
		await sql.unsafe(
			`${roleStatement} ${quoteIdentifier(name)} with login connection limit ${String(BRIDGE_CONNECTION_LIMIT)} password ${quoteLiteral(verifier)}`
		);
		await sql.unsafe(`grant ${quoteIdentifier(name)} to current_user`);
		const [database] = await sql`select 1 from pg_database where datname = ${name}`;
		if (database === undefined) {
			await sql.unsafe(`create database ${quoteIdentifier(name)} owner ${quoteIdentifier(name)}`);
		}
		await sql.unsafe(`revoke connect on database ${quoteIdentifier(name)} from public`);
	} finally {
		await sql.end({ timeout: 5 });
	}
	return makeBridgeDatabaseUrl(adminUrl, bridgeId, password);
}

export async function hasBridgeDatabase(adminUrl: string, bridgeId: string): Promise<boolean> {
	const sql = postgres(adminUrl, { max: 1, onnotice: () => undefined });
	try {
		const name = makeBridgeDatabaseName(bridgeId);
		return (await sql`select 1 from pg_database where datname = ${name}`).length === 1;
	} finally {
		await sql.end({ timeout: 5 });
	}
}

// Drops the bridge's database, closing the connections left to it, then its role; either already
// gone is no error.
export async function dropBridgeDatabase(adminUrl: string, bridgeId: string): Promise<void> {
	const name = makeBridgeDatabaseName(bridgeId);
	const sql = postgres(adminUrl, { max: 1, onnotice: () => undefined });
	try {
		await sql.unsafe(`drop database if exists ${quoteIdentifier(name)} with (force)`);
		await sql.unsafe(`drop role if exists ${quoteIdentifier(name)}`);
	} finally {
		await sql.end({ timeout: 5 });
	}
}

// Runs the work on the bridge's database, as the bridge's role, through the bridge's own queries,
// then closes the connection.
export async function withBridgeDatabase<T>(
	deps: Pick<BridgeRunnerDeps, 'config' | 'secretBox'>,
	bridge: BridgeRow,
	work: (database: DatabaseHandle) => Promise<T>
): Promise<T> {
	const { databasePassword } = openSecrets(deps, bridge);
	const database = connectDatabase(
		makeBridgeDatabaseUrl(deps.config.databaseAdminUrl, bridge.id, databasePassword),
		{
			max: READ_CONNECTIONS,
			statementTimeoutMs: READ_STATEMENT_TIMEOUT_MS,
			lockTimeoutMs: READ_LOCK_TIMEOUT_MS
		}
	);
	try {
		return await work(database);
	} finally {
		await database.close();
	}
}

// The URL the bridge connects with, which the platform connects with too, to read what the
// bridge's database holds.
function makeBridgeDatabaseUrl(adminUrl: string, bridgeId: string, password: string): string {
	const name = makeBridgeDatabaseName(bridgeId);
	const url = new URL(adminUrl);
	url.username = name;
	url.password = password;
	url.pathname = `/${name}`;
	return url.toString();
}

// The verifier Postgres stores for a password, as RFC 5802 and RFC 7677 make it: Postgres takes a
// password in this form as already encrypted.
export function makeScramVerifier(password: string): string {
	const salt = randomBytes(16);
	const saltedPassword = pbkdf2Sync(password, salt, SCRAM_ITERATIONS, 32, 'sha256');
	const clientKey = createHmac('sha256', saltedPassword).update('Client Key').digest();
	const storedKey = createHash('sha256').update(clientKey).digest();
	const serverKey = createHmac('sha256', saltedPassword).update('Server Key').digest();
	return `SCRAM-SHA-256$${SCRAM_ITERATIONS}:${salt.toString('base64')}$${storedKey.toString('base64')}:${serverKey.toString('base64')}`;
}

function quoteIdentifier(name: string): string {
	return `"${name.replaceAll('"', '""')}"`;
}

function quoteLiteral(value: string): string {
	return `'${value.replaceAll("'", "''")}'`;
}
