import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

import { runContainer, type Container } from './docker.js';
import { waitUntil } from './wait.js';

const POSTGRES_IMAGE = 'postgres:17';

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
		POSTGRES_IMAGE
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
	const sql = postgres(adminUrl, { max: 1, onnotice: () => undefined });
	try {
		await sql.unsafe(`create database ${name}`);
	} finally {
		await sql.end();
	}
	const url = new URL(adminUrl);
	url.pathname = `/${name}`;
	return url.toString();
}

// Every row of every table of the database, as text: what a dump of it would hand out.
export async function dumpDatabase(url: string): Promise<string> {
	const sql = postgres(url, { max: 1, onnotice: () => undefined });
	try {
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
