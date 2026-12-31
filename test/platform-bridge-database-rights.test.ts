import { randomBytes } from 'node:crypto';
import postgres from 'postgres';
import { afterEach, describe, expect, inject, it } from 'vitest';

import {
	dropBridgeDatabase,
	ensureBridgeDatabase,
	makeBridgeDatabaseName
} from '../src/platform/bridges/databases.js';

// What a bridge's role may do on the Postgres server that its database shares with the others' and
// the platform's: connect to its own database alone, through a bounded number of connections. The
// platform makes it with a role that is no superuser, as a managed Postgres gives one.

const INSUFFICIENT_PRIVILEGE = '42501';
const TOO_MANY_CONNECTIONS = '53300';
// The bridge's pool of 28 connections, and the 4 that the platform reads its database with.
const CONNECTIONS_OF_A_BRIDGE = 32;

describe("a bridge's role on the Postgres server", () => {
	const cleanups: (() => Promise<void>)[] = [];

	afterEach(async () => {
		for (const clean of cleanups.splice(0).toReversed()) await clean();
	});

	const connectAs = (url: string): postgres.Sql => {
		const sql = postgres(url, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
		cleanups.push(() => sql.end({ timeout: 5 }));
		return sql;
	};
	const changeUrl = (
		url: string,
		changes: { user?: string; password?: string; database?: string }
	): string => {
		const changed = new URL(url);
		if (changes.user !== undefined) changed.username = changes.user;
		if (changes.password !== undefined) changed.password = changes.password;
		if (changes.database !== undefined) changed.pathname = `/${changes.database}`;
		return changed.toString();
	};
	const makeId = (): string => randomBytes(6).toString('hex');

	// The role that makes the bridges' databases: no superuser, with CREATEROLE and CREATEDB.
	const makeCreatorUrl = async (): Promise<string> => {
		const superuser = connectAs(inject('postgresAdminUrl'));
		const creator = `creator_${makeId()}`;
		await superuser.unsafe(`create role ${creator} login password 'creator' createrole createdb`);
		cleanups.push(async () => {
			await superuser.unsafe(`drop owned by ${creator}`);
			await superuser.unsafe(`drop role if exists ${creator}`);
		});
		return changeUrl(inject('postgresAdminUrl'), { user: creator, password: 'creator' });
	};
	// A bridge's database and role, as the platform makes them, and the URL the bridge connects with.
	const makeBridge = async (creatorUrl: string): Promise<{ id: string; url: string }> => {
		const id = makeId();
		const url = await ensureBridgeDatabase(creatorUrl, id, randomBytes(12).toString('hex'));
		cleanups.push(() => dropBridgeDatabase(creatorUrl, id));
		return { id, url };
	};
	// A role that has nothing to do with the bridges, as the notification service's has.
	const makeOutsiderRole = async (): Promise<string> => {
		const superuser = connectAs(inject('postgresAdminUrl'));
		const outsider = `outsider_${makeId()}`;
		await superuser.unsafe(`create role ${outsider} login password 'outsider'`);
		cleanups.push(async () => {
			await superuser.unsafe(`drop role if exists ${outsider}`);
		});
		return outsider;
	};
	const findConnectError = async (url: string): Promise<unknown> => {
		const sql = postgres(url, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
		try {
			await sql`select 1`;
			return null;
		} catch (error: unknown) {
			return error;
		} finally {
			await sql.end({ timeout: 5 });
		}
	};
	const readConnectionLimit = async (roleName: string): Promise<number | undefined> => {
		const superuser = connectAs(inject('postgresAdminUrl'));
		const [role] = await superuser<{ limit: number }[]>`
			select rolconnlimit as limit from pg_roles where rolname = ${roleName}
		`;
		return role?.limit;
	};

	it("connects to its own database, and no other bridge's role, nor any role but the one that made it, connects to it", async () => {
		const creatorUrl = await makeCreatorUrl();
		const first = await makeBridge(creatorUrl);
		const second = await makeBridge(creatorUrl);
		const outsider = await makeOutsiderRole();
		const secondName = makeBridgeDatabaseName(second.id);

		expect(await findConnectError(first.url)).toBeNull();
		// The role that made the database keeps its way in, as a member of the bridge's role.
		expect(await findConnectError(changeUrl(creatorUrl, { database: secondName }))).toBeNull();
		expect(await findConnectError(changeUrl(first.url, { database: secondName }))).toMatchObject({
			code: INSUFFICIENT_PRIVILEGE
		});
		expect(
			await findConnectError(
				changeUrl(inject('postgresAdminUrl'), {
					user: outsider,
					password: 'outsider',
					database: secondName
				})
			)
		).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
	});

	it('holds its role to the connections that the bridge and the platform need', async () => {
		const creatorUrl = await makeCreatorUrl();
		const bridge = await makeBridge(creatorUrl);

		expect(await readConnectionLimit(makeBridgeDatabaseName(bridge.id))).toBe(
			CONNECTIONS_OF_A_BRIDGE
		);
	});

	it('refuses the connection past that number', async () => {
		const creatorUrl = await makeCreatorUrl();
		const bridge = await makeBridge(creatorUrl);
		const clients = Array.from({ length: CONNECTIONS_OF_A_BRIDGE + 1 }, () =>
			connectAs(bridge.url)
		);

		const outcomes = await Promise.allSettled(clients.map((client) => client`select 1`));

		const refused = outcomes.filter(({ status }) => status === 'rejected');
		expect(refused).toHaveLength(1);
		expect(refused[0]).toMatchObject({ reason: { code: TOO_MANY_CONNECTIONS } });
	});

	it("gives a role and a database that the platform made before both limits when the bridge's database step runs again", async () => {
		const creatorUrl = await makeCreatorUrl();
		const id = makeId();
		const name = makeBridgeDatabaseName(id);
		// As the platform made them before: a role that has no limit, and a database that every role
		// connects to.
		const creator = connectAs(creatorUrl);
		await creator.unsafe(`create role "${name}" login password 'older'`);
		await creator.unsafe(`grant "${name}" to current_user`);
		await creator.unsafe(`create database "${name}" owner "${name}"`);
		cleanups.push(() => dropBridgeDatabase(creatorUrl, id));
		const outsider = await makeOutsiderRole();
		const outsiderUrl = changeUrl(inject('postgresAdminUrl'), {
			user: outsider,
			password: 'outsider',
			database: name
		});
		expect(await findConnectError(outsiderUrl)).toBeNull();
		expect(await readConnectionLimit(name)).toBe(-1);

		const url = await ensureBridgeDatabase(creatorUrl, id, 'newer');

		expect(await findConnectError(outsiderUrl)).toMatchObject({ code: INSUFFICIENT_PRIVILEGE });
		expect(await readConnectionLimit(name)).toBe(CONNECTIONS_OF_A_BRIDGE);
		expect(await findConnectError(url)).toBeNull();
	});

	it("keeps a bridge's role out of the platform's own database once whoever made it applied the guide's SQL", async () => {
		const creatorUrl = await makeCreatorUrl();
		const bridge = await makeBridge(creatorUrl);
		const superuser = connectAs(inject('postgresAdminUrl'));
		const platformRole = `platform_${makeId()}`;
		const platformDatabase = `platform_${makeId()}`;
		await superuser.unsafe(`create role ${platformRole} login password 'platform'`);
		await superuser.unsafe(`create database ${platformDatabase} owner ${platformRole}`);
		cleanups.push(async () => {
			await superuser.unsafe(`drop database if exists ${platformDatabase} with (force)`);
			await superuser.unsafe(`drop role if exists ${platformRole}`);
		});
		const bridgeToPlatform = changeUrl(bridge.url, { database: platformDatabase });
		expect(await findConnectError(bridgeToPlatform)).toBeNull();

		await superuser.unsafe(`revoke connect on database ${platformDatabase} from public`);
		await superuser.unsafe(`grant connect on database ${platformDatabase} to ${platformRole}`);

		expect(await findConnectError(bridgeToPlatform)).toMatchObject({
			code: INSUFFICIENT_PRIVILEGE
		});
		expect(
			await findConnectError(
				changeUrl(inject('postgresAdminUrl'), {
					user: platformRole,
					password: 'platform',
					database: platformDatabase
				})
			)
		).toBeNull();
	});
});
