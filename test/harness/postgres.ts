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
