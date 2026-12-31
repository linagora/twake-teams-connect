import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { MOST_PENDING_CONNECTIONS } from '../src/platform/connections/ask.js';
import { signAgreement } from './harness/agreements.js';
import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

// How many connection URLs a bridge holds that nobody used yet, when the people of its organization
// ask for them: the table and the list the console reads stay as long as a person who asks again and
// again would make them, up to the most the platform allows.

const ADA: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const WALT: FakePerson = { email: 'walt.wayne@example.test', name: 'Walt Wayne' };
const TONY: FakePerson = { email: 'tony.stark@example.test', name: 'Tony Stark' };

interface TracedChange {
	readonly action: string;
	readonly author: { readonly kind: string; readonly email?: string };
	readonly outcome: string;
}

describe('the connection URLs that wait for a bridge', () => {
	let sso: FakeSso;
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let walt: ConsoleSession;
	let tony: ConsoleSession;
	let wayneBridgeId = '';

	const createBridge = async (organizationId: string): Promise<string> => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: `${organizationId}.example.test`,
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: `https://chat.${organizationId}.example.test`
		});
		expect(created.status).toBe(201);
		const { id } = created.body as { id: string };
		await signAgreement(platform, id);
		return id;
	};
	const askAsWalt = async (): Promise<{ status: number; id: string | null }> => {
		const answer = await walt.call('POST', '/organizations/wayne/connections', { role: 'partner' });
		const connection = (answer.body as { connection?: { id: string } }).connection;
		return { status: answer.status, id: connection?.id ?? null };
	};
	const readPending = async (session: ConsoleSession, organization: string): Promise<number> => {
		const answer = await session.call('GET', `/organizations/${organization}/tenants`);
		return (answer.body as { connections: unknown[] }).connections.length;
	};
	const readRefusalsOfWalt = async (): Promise<number> => {
		const page = await platform.callApi('GET', '/trace?organization=wayne&limit=200');
		return (page.body as { records: TracedChange[] }).records.filter(
			({ action, author, outcome }) =>
				action === 'connection.ask' && author.email === WALT.email && outcome === 'invalid'
		).length;
	};

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		directory.setDirectory([
			{
				id: 'wayne',
				name: 'Wayne',
				domain: 'wayne.example.test',
				users: [{ uid: 'walt', displayName: WALT.name, mail: WALT.email, role: 'owner' }]
			},
			{
				id: 'stark',
				name: 'Stark',
				domain: 'stark.example.test',
				users: [{ uid: 'tony', displayName: TONY.name, mail: TONY.email, role: 'owner' }]
			}
		]);
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email], ldapRest: directory }
		});
		const client = makeConsoleClient(platform, sso);
		walt = client.signIn(WALT);
		tony = client.signIn(TONY);
		wayneBridgeId = await createBridge('wayne');
		await createBridge('stark');
	}, 180_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await directory?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('gives an organization admin the URLs the platform allows, refuses the next ones and records that refusal once, and gives one again when a URL is revoked', async () => {
		const asked: string[] = [];
		for (let count = 0; count < MOST_PENDING_CONNECTIONS; count++) {
			const answer = await askAsWalt();
			expect([count, answer.status]).toEqual([count, 201]);
			asked.push(answer.id ?? '');
		}

		const refusals = [await askAsWalt(), await askAsWalt(), await askAsWalt()];

		expect(refusals.map(({ status }) => status)).toEqual([409, 409, 409]);
		const refused = await walt.call('POST', '/organizations/wayne/connections', {
			role: 'partner'
		});
		expect(refused).toMatchObject({ status: 409, body: { error: 'too many pending' } });
		expect(await readPending(walt, 'wayne')).toBe(MOST_PENDING_CONNECTIONS);
		// The same refusal, met again by the same person, is one record of the trace.
		expect(await readRefusalsOfWalt()).toBe(1);
		// Another bridge holds its own.
		expect(
			(await tony.call('POST', '/organizations/stark/connections', { role: 'partner' })).status
		).toBe(201);
		// A revocation makes room for one, and for no more.
		const revoked = await walt.call('DELETE', `/organizations/wayne/connections/${asked[0] ?? ''}`);
		expect(revoked.status).toBe(200);
		expect((await askAsWalt()).status).toBe(201);
		expect((await askAsWalt()).status).toBe(409);
		expect(await readPending(walt, 'wayne')).toBe(MOST_PENDING_CONNECTIONS);
		// The command line holds the admin token, whose holder runs the platform: it has no limit here.
		const fromCommandLine = await platform.callApi(
			'POST',
			`/bridges/${wayneBridgeId}/connections`,
			{
				role: 'partner'
			}
		);
		expect(fromCommandLine.status).toBe(201);
	}, 180_000);
});
