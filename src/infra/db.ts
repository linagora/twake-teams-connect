import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres, { type ReservedSql, type Sql } from 'postgres';

// One lock for the migrations of every service of the repository. Replicas starting together run
// them one at a time, and so do two services sharing a database: drizzle creates its schema at each
// run, which fails in one of two sessions doing it at once (docs/decisions.md, 2026-12-16).
const MIGRATION_LOCK = 'twake-teams-connect:migrations';

// A service's migrations: the folder drizzle-kit writes them to, and the table that records which
// of them ran. Drizzle runs only the migrations newer than the last one its table records, so each
// service sharing a database needs a table of its own.
export interface MigrationHistory {
	readonly folder: string;
	readonly table: string;
}

export type Database = PostgresJsDatabase;
type TransactionCallback = Parameters<Database['transaction']>[0];
export type DatabaseTransaction = Parameters<TransactionCallback>[0];

export interface DatabaseHandle {
	readonly sql: Sql;
	readonly db: Database;
	isAnswering(): Promise<boolean>;
	close(): Promise<void>;
}

// What each connection asks of Postgres for the day its service's machine is lost, with no word to
// end the session: by default Postgres keeps such a session, and the advisory locks it holds, until
// the system's TCP gives up, more than two hours on Linux, while the service that starts in its place
// waits for the same locks. A session silent for a minute is probed every ten seconds, and one whose
// answers nobody acknowledges is given as long: either ends after a minute and a half.
const LOST_CLIENT_SETTINGS = {
	tcp_keepalives_idle: 60,
	tcp_keepalives_interval: 10,
	tcp_keepalives_count: 3,
	tcp_user_timeout: 90_000
} as const;

// The connections that a service's pool opens at most, for the queries of a service of the
// repository: an advisory lock holds a connection of its own, out of the pool, while it lasts, up to
// sixteen at once (architecture.md, Sending), and the pool keeps twelve more for the queries made
// meanwhile and for the HTTP routes.
export const POOL_CONNECTIONS = 28;

// What a handle is held to where the database is not the service's own: fewer connections, and a
// time after which Postgres cancels a statement that runs, or that waits for a lock, the same on
// each connection of the pool.
export interface ConnectionLimits {
	readonly max?: number;
	readonly statementTimeoutMs?: number;
	readonly lockTimeoutMs?: number;
}

export function connectDatabase(url: string, limits: ConnectionLimits = {}): DatabaseHandle {
	// postgres.js prints server notices on stdout by default, which would break the JSON log
	// stream. The settings go in the connection's start-up message, which no `ALTER ROLE ... SET` of
	// the database's owner overrides.
	const sql = postgres(url, {
		max: limits.max ?? POOL_CONNECTIONS,
		onnotice: () => undefined,
		connection: {
			...LOST_CLIENT_SETTINGS,
			...(limits.statementTimeoutMs === undefined
				? {}
				: { statement_timeout: limits.statementTimeoutMs }),
			...(limits.lockTimeoutMs === undefined ? {} : { lock_timeout: limits.lockTimeoutMs })
		}
	});
	return {
		sql,
		db: drizzle(sql),
		isAnswering: async () => {
			try {
				await sql`select 1`;
				return true;
			} catch {
				return false;
			}
		},
		close: () => sql.end({ timeout: 5 })
	};
}

// The database's clock, which every process of the bridge shares where their own may differ, to the
// millisecond. Drizzle's driver leaves timestamps as text, hence the number of milliseconds.
export async function fetchDatabaseNow(database: DatabaseHandle): Promise<Date> {
	const [row] = await database.sql<{ ms: number }[]>`
		select floor(extract(epoch from now()) * 1000)::float8 as ms
	`;
	if (row === undefined) throw new Error('The database gave no time');
	return new Date(row.ms);
}

export async function migrateUnderLock(
	database: DatabaseHandle,
	history: MigrationHistory
): Promise<void> {
	await withAdvisoryLock(database.sql, MIGRATION_LOCK, () =>
		migrate(database.db, { migrationsFolder: history.folder, migrationsTable: history.table })
	);
}

// Waits for the lock, runs the work under it, and returns what the work returns.
export async function withAdvisoryLock<T>(
	sql: Sql,
	name: string,
	work: () => Promise<T>
): Promise<T> {
	const connection = await sql.reserve();
	try {
		await connection`select pg_advisory_lock(hashtextextended(${name}, 0))`;
		try {
			return await work();
		} finally {
			await unlock(connection, name);
		}
	} finally {
		connection.release();
	}
}

// Runs the work only when no other replica holds the lock; tells whether it ran.
export async function withAdvisoryLockIfFree(
	sql: Sql,
	name: string,
	work: () => Promise<void>
): Promise<boolean> {
	const connection = await sql.reserve();
	try {
		const [row] = await connection<{ locked: boolean }[]>`
			select pg_try_advisory_lock(hashtextextended(${name}, 0)) as locked`;
		if (row?.locked !== true) return false;
		try {
			await work();
		} finally {
			await unlock(connection, name);
		}
		return true;
	} finally {
		connection.release();
	}
}

// Postgres releases a session's advisory locks when its connection ends, and only then does an
// unlock fail: the work's outcome, success or failure, stays the caller's. Tells whether the
// unlock went through.
async function unlock(connection: ReservedSql, name: string): Promise<boolean> {
	try {
		await connection`select pg_advisory_unlock(hashtextextended(${name}, 0))`;
		return true;
	} catch {
		return false;
	}
}
