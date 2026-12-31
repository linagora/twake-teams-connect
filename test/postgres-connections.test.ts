import { rmSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { z } from 'zod';

import { connectDatabase } from '../src/infra/db.js';
import { makeTestAuthority, type TestAuthority } from './harness/certificates.js';
import { startPostgresWithTls, type PostgresServer } from './harness/postgres.js';
import { runCommandToItsEnd } from './harness/service-process.js';

// More than the hundred clients Postgres allows by default, fewer than the bridges of the files that
// run at once may hold.
const CLIENTS_AT_ONCE = 150;
const CONNECT_TIMEOUT_SECONDS = 10;

describe("the suite's Postgres", () => {
	it("lets in the connections of the bridges that the files running at once keep, past Postgres' default hundred", async () => {
		const clients = Array.from({ length: CLIENTS_AT_ONCE }, () =>
			postgres(inject('postgresAdminUrl'), { max: 1, connect_timeout: CONNECT_TIMEOUT_SECONDS })
		);

		try {
			const answers = await Promise.all(clients.map((client) => client`select 1 as answer`));

			expect(answers.map(([row]) => row?.['answer'])).toEqual(clients.map(() => 1));
		} finally {
			await Promise.all(clients.map((client) => client.end({ timeout: 1 })));
		}
	});
});

// The settings are read on the connection itself, since no other session sees them. What they do to a
// client whose machine is lost takes a minute and a half, and a network to cut: a run showed it
// (docs/decisions.md, 2026-12-31).
describe('a connection of a service', () => {
	it('has Postgres end its session, with the locks it holds, a minute and a half after its machine is lost', async () => {
		const database = connectDatabase(inject('postgresAdminUrl'));

		try {
			const rows = await database.sql<{ name: string; setting: string }[]>`
				select name, setting from pg_settings where name like 'tcp%' order by name
			`;

			expect(Object.fromEntries(rows.map(({ name, setting }) => [name, setting]))).toEqual({
				tcp_keepalives_count: '3',
				tcp_keepalives_idle: '60',
				tcp_keepalives_interval: '10',
				tcp_user_timeout: '90000'
			});
		} finally {
			await database.close();
		}
	});
});

// What test/harness/database-probe.ts prints: whether it got through, and whether TLS carried the
// connection, or the code of the error that stopped it.
const probeResult = z.discriminatedUnion('connected', [
	z.strictObject({ connected: z.literal(true), encrypted: z.boolean() }),
	z.strictObject({ connected: z.literal(false), code: z.string().nullable() })
]);

// The chart mounts the authority's certificate and sets NODE_EXTRA_CA_CERTS to it, so that a
// DATABASE_URL that ends with ?sslmode=verify-full connects to a Postgres whose certificate no
// public authority signed. These runs connect as each service does, from a process of its own that
// gets the environment the chart gives.
describe('a Postgres whose certificate an authority of its own signed', () => {
	let authority: TestAuthority;
	let server: PostgresServer;

	beforeAll(async () => {
		authority = makeTestAuthority('IP:127.0.0.1');
		server = await startPostgresWithTls(authority);
	}, 120_000);

	afterAll(async () => {
		await server?.container.remove();
		if (authority !== undefined) rmSync(authority.directory, { recursive: true, force: true });
	});

	async function connect(
		query: string,
		env: Readonly<Record<string, string>> = {},
		host = '127.0.0.1'
	): Promise<z.infer<typeof probeResult>> {
		const url = new URL(server.adminUrl);
		url.hostname = host;
		url.search = query;
		const ended = await runCommandToItsEnd('test/harness/database-probe.ts', [], {
			DATABASE_URL: url.toString(),
			...env
		});
		const line = ended.stdout.trim();
		if (line === '') throw new Error(`The probe printed nothing:\n${ended.stderr.join('\n')}`);
		return probeResult.parse(JSON.parse(line));
	}

	it('refuses the certificate of an authority that Node does not trust, when the URL asks to verify it', async () => {
		const result = await connect('sslmode=verify-full');

		expect(result).toMatchObject({ connected: false });
		expect(result).toMatchObject({
			code: expect.stringMatching(/^(UNABLE_TO_VERIFY_LEAF_SIGNATURE|SELF_SIGNED_CERT_IN_CHAIN)$/u)
		});
	}, 60_000);

	it("connects through TLS once NODE_EXTRA_CA_CERTS names the authority's file", async () => {
		const result = await connect('sslmode=verify-full', {
			NODE_EXTRA_CA_CERTS: authority.authorityFile
		});

		expect(result).toEqual({ connected: true, encrypted: true });
	}, 60_000);

	it("refuses a certificate made for another host name, though Node trusts its authority's", async () => {
		const result = await connect(
			'sslmode=verify-full',
			{ NODE_EXTRA_CA_CERTS: authority.authorityFile },
			'localhost'
		);

		expect(result).toEqual({ connected: false, code: 'ERR_TLS_CERT_ALTNAME_INVALID' });
	}, 60_000);

	it('connects through TLS with the authority trusted for the database alone, when the URL names its file as sslrootcert', async () => {
		const result = await connect(
			`sslmode=verify-full&sslrootcert=${encodeURIComponent(authority.authorityFile)}`
		);

		expect(result).toEqual({ connected: true, encrypted: true });
	}, 60_000);

	it('encrypts a connection that asks for sslmode=require, whoever made the certificate', async () => {
		const result = await connect('sslmode=require');

		expect(result).toEqual({ connected: true, encrypted: true });
	}, 60_000);
});
