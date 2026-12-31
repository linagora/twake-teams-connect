import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterEach, describe, expect, inject, it } from 'vitest';

import { connectDatabase, type DatabaseHandle } from '../src/infra/db.js';
import { createDatabase } from './harness/postgres.js';

// The limits that the platform puts on its connections to a bridge's database, which the bridge's
// role owns: a role may set what it likes as its own defaults, a view may call pg_sleep, and neither
// may keep the platform waiting.

const QUERY_CANCELED = '57014';
const LOCK_NOT_AVAILABLE = '55P03';

describe('a connection to a database that another role owns, with limits on how long a statement or a lock may take', () => {
	const closers: (() => Promise<void>)[] = [];

	afterEach(async () => {
		for (const close of closers.splice(0).toReversed()) await close();
	});

	// A database with a role of its own whose defaults lift both limits, as a bridge's role may set
	// them for itself, and the role's URL.
	const makeRoleDatabase = async (): Promise<{
		readonly adminUrl: string;
		readonly roleUrl: string;
	}> => {
		const adminUrl = await createDatabase(inject('postgresAdminUrl'));
		const role = `role_${randomUUID().replaceAll('-', '')}`;
		const password = randomUUID();
		const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
		closers.push(() => admin.end({ timeout: 5 }));
		await admin.unsafe(`create role ${role} login password '${password}'`);
		await admin.unsafe(`alter role ${role} set statement_timeout = 0`);
		await admin.unsafe(`alter role ${role} set lock_timeout = 0`);
		await admin.unsafe(`create table held (id int)`);
		await admin.unsafe(`grant all on held to ${role}`);
		const url = new URL(adminUrl);
		url.username = role;
		url.password = password;
		return { adminUrl, roleUrl: url.toString() };
	};
	const connect = (url: string, limits?: Parameters<typeof connectDatabase>[1]): DatabaseHandle => {
		const database = connectDatabase(url, limits);
		closers.push(() => database.close());
		return database;
	};

	it('ends a statement past its statement timeout, whatever the role sets for itself', async () => {
		const { roleUrl } = await makeRoleDatabase();
		const database = connect(roleUrl, { statementTimeoutMs: 300, lockTimeoutMs: 200 });
		const started = Date.now();

		const failure: unknown = await database.sql`select pg_sleep(30)`.then(
			() => null,
			(error: unknown) => error
		);

		expect(failure).toMatchObject({ code: QUERY_CANCELED });
		expect(Date.now() - started).toBeLessThan(10_000);
		expect((await database.sql`show statement_timeout`)[0]).toEqual({ statement_timeout: '300ms' });
	});

	it('gives up on a lock past its lock timeout, whatever the role sets for itself', async () => {
		const { adminUrl, roleUrl } = await makeRoleDatabase();
		const database = connect(roleUrl, { statementTimeoutMs: 30_000, lockTimeoutMs: 300 });
		const holder = postgres(adminUrl, { max: 1, onnotice: () => undefined });
		closers.push(() => holder.end({ timeout: 5 }));

		const failure = await holder.begin(async (transaction) => {
			await transaction`lock table held in access exclusive mode`;
			return database.sql`select * from held`.then(
				() => null,
				(error: unknown) => error
			);
		});

		expect(failure).toMatchObject({ code: LOCK_NOT_AVAILABLE });
	});

	it('sets neither limit on a connection that is given none, as the bridge’s own pool', async () => {
		const { roleUrl } = await makeRoleDatabase();
		const database = connect(roleUrl);

		expect((await database.sql`show statement_timeout`)[0]).toEqual({ statement_timeout: '0' });
		expect((await database.sql`show lock_timeout`)[0]).toEqual({ lock_timeout: '0' });
	});

	it('keeps the connections it may open to a few, when it is given a count', async () => {
		const { adminUrl, roleUrl } = await makeRoleDatabase();
		const database = connect(roleUrl, { max: 2, statementTimeoutMs: 5_000, lockTimeoutMs: 5_000 });
		const admin = postgres(adminUrl, { max: 1, onnotice: () => undefined });
		closers.push(() => admin.end({ timeout: 5 }));

		const running = Promise.all([1, 2, 3, 4, 5, 6].map(() => database.sql`select pg_sleep(1)`));
		await sleep(500);
		const [sessions] = await admin<{ count: number }[]>`
			select count(*)::int as count from pg_stat_activity
			where usename = ${new URL(roleUrl).username}
		`;
		await running;

		expect(sessions?.count).toBe(2);
	});
});
