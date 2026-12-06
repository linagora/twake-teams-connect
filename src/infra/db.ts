import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { fileURLToPath } from 'node:url';
import postgres, { type Sql } from 'postgres';

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../drizzle', import.meta.url));
const MIGRATION_LOCK = 'twake-teams-connect:migrations';

export type Database = PostgresJsDatabase;
type TransactionCallback = Parameters<Database['transaction']>[0];
export type DatabaseTransaction = Parameters<TransactionCallback>[0];

export interface DatabaseHandle {
	readonly sql: Sql;
	readonly db: Database;
	isAnswering(): Promise<boolean>;
	close(): Promise<void>;
}

export function connectDatabase(url: string): DatabaseHandle {
	// An advisory lock holds a connection of its own, out of the pool, while it lasts: up to eleven
	// at once (architecture.md, Sending). The pool keeps at least as many for the queries made
	// meanwhile and for the HTTP routes. postgres.js prints server notices on stdout by default,
	// which would break the JSON log stream.
	const sql = postgres(url, { max: 22, onnotice: () => undefined });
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

// Replicas starting together run the migrations one at a time.
export async function migrateUnderLock(database: DatabaseHandle): Promise<void> {
	await withAdvisoryLock(database.sql, MIGRATION_LOCK, () =>
		migrate(database.db, { migrationsFolder: MIGRATIONS_FOLDER })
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
			await connection`select pg_advisory_unlock(hashtextextended(${name}, 0))`;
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
			await connection`select pg_advisory_unlock(hashtextextended(${name}, 0))`;
		}
		return true;
	} finally {
		connection.release();
	}
}
