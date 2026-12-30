import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { signAgreement } from './harness/agreements.js';
import { visit } from './harness/browser.js';
import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	fetchAuthorRefusal,
	fetchStoredConnectionAuthor,
	fetchStoredTraceAuthors,
	migrateUpTo,
	PLATFORM_MIGRATIONS,
	saveEarlierConnection,
	saveEarlierTraceRecord,
	type StoredAuthor
} from './harness/postgres.js';

// Who changes the platform, and how the trace tells it: the application a change came through and
// the role its person acted in, kept with the person's own address and, for the console's, the
// subject the single sign-on gave. The SSO gives each person a subject that is not their address,
// so that a record that swapped the two would fail.
const ORGANIZATION = 'org-east';
const ADA: FakePerson = {
	email: 'ada.admin@example.test',
	name: 'Ada Admin',
	subject: 'subject-of-ada'
};
const OLGA: FakePerson = {
	email: 'olga.owner@example.test',
	name: 'Olga Owner',
	subject: 'subject-of-olga'
};
const EARLIER: FakePerson = {
	email: 'earl.earlier@example.test',
	name: 'Earl Earlier',
	subject: 'subject-of-earl'
};

function makeConsoleAuthor(person: FakePerson, role: string): StoredAuthor {
	return {
		kind: 'person',
		application: 'console',
		role,
		subject: person.subject ?? null,
		email: person.email
	};
}
const COMMAND_LINE_AUTHOR: StoredAuthor = {
	kind: 'command-line',
	application: 'command-line',
	role: null,
	subject: null,
	email: null
};

type StoredColumns = Partial<Omit<StoredAuthor, 'kind'>>;

function makeStoredCommandLine(columns: StoredColumns): StoredAuthor {
	return { ...COMMAND_LINE_AUTHOR, ...columns };
}

function makeStoredPerson(columns: StoredColumns): StoredAuthor {
	return {
		kind: 'person',
		application: null,
		role: null,
		subject: null,
		email: ADA.email,
		...columns
	};
}

// The rules of the tables' checks, one to a check, which the tables name after their own prefix.
const COMMAND_LINE_RULE = 'command_line_has_no_person';
const ADDRESS_AND_ROLE_RULE = 'person_has_address_and_role_with_application';
const SUBJECT_RULE = 'person_has_subject_unless_named_by_application';

interface AuthorCase {
	readonly name: string;
	readonly author: StoredAuthor;
	// The rule that refuses the author, which is the only one it breaks, or null for one that the
	// tables keep.
	readonly refusedBy: string | null;
}

const ADA_SUBJECT = ADA.subject ?? null;
const AUTHOR_CASES: readonly AuthorCase[] = [
	{ name: 'keeps the command line', author: COMMAND_LINE_AUTHOR, refusedBy: null },
	{
		name: 'keeps the command line of the build before, which has no application',
		author: makeStoredCommandLine({ application: null }),
		refusedBy: null
	},
	{
		name: "keeps the console's person, by their subject and address, with a role",
		author: makeStoredPerson({
			application: 'console',
			role: 'platform-admin',
			subject: ADA_SUBJECT
		}),
		refusedBy: null
	},
	{
		name: "keeps Twake Pro's person, by their address alone, with a role",
		author: makeStoredPerson({ application: 'twake-pro', role: 'organization-admin' }),
		refusedBy: null
	},
	{
		name: "keeps the dashboard's person, by their address alone, with a role",
		author: makeStoredPerson({ application: 'dashboard', role: 'platform-admin' }),
		refusedBy: null
	},
	{
		name: 'keeps a person of the build before, who has a subject and neither application nor role',
		author: makeStoredPerson({ subject: ADA_SUBJECT }),
		refusedBy: null
	},
	{
		name: 'refuses the command line with an address',
		author: makeStoredCommandLine({ email: ADA.email }),
		refusedBy: COMMAND_LINE_RULE
	},
	{
		name: 'refuses the command line with a role',
		author: makeStoredCommandLine({ role: 'platform-admin' }),
		refusedBy: COMMAND_LINE_RULE
	},
	{
		name: 'refuses the command line with a subject',
		author: makeStoredCommandLine({ subject: ADA_SUBJECT }),
		refusedBy: COMMAND_LINE_RULE
	},
	{
		name: 'refuses the command line as another application',
		author: makeStoredCommandLine({ application: 'console' }),
		refusedBy: COMMAND_LINE_RULE
	},
	{
		name: 'refuses a person of an application with no address',
		author: makeStoredPerson({
			application: 'twake-pro',
			role: 'organization-admin',
			email: null
		}),
		refusedBy: ADDRESS_AND_ROLE_RULE
	},
	{
		name: 'refuses a person with an application and no role',
		author: makeStoredPerson({ application: 'dashboard' }),
		refusedBy: ADDRESS_AND_ROLE_RULE
	},
	{
		name: 'refuses a person with a role and no application',
		author: makeStoredPerson({ role: 'organization-admin', subject: ADA_SUBJECT }),
		refusedBy: ADDRESS_AND_ROLE_RULE
	},
	{
		name: 'refuses a person of an application that the platform does not know',
		author: makeStoredPerson({
			application: 'teams',
			role: 'organization-admin',
			subject: ADA_SUBJECT
		}),
		refusedBy: ADDRESS_AND_ROLE_RULE
	},
	{
		name: "refuses Twake Pro's person with a subject",
		author: makeStoredPerson({
			application: 'twake-pro',
			role: 'organization-admin',
			subject: ADA_SUBJECT
		}),
		refusedBy: SUBJECT_RULE
	},
	{
		name: "refuses the dashboard's person with a subject",
		author: makeStoredPerson({
			application: 'dashboard',
			role: 'platform-admin',
			subject: ADA_SUBJECT
		}),
		refusedBy: SUBJECT_RULE
	},
	{
		name: "refuses the console's person with no subject",
		author: makeStoredPerson({ application: 'console', role: 'platform-admin' }),
		refusedBy: SUBJECT_RULE
	},
	{
		name: 'refuses a person of the build before with no subject',
		author: makeStoredPerson({}),
		refusedBy: SUBJECT_RULE
	}
];

interface Asked {
	readonly connection: { readonly id: string; readonly url: string };
}

interface TraceAnswer {
	readonly author: object;
	readonly organizationId: string;
	readonly action: string;
	readonly outcome: string;
}

// A record of the trace as the database keeps it: what the change was and how it ended, and the
// author in the columns that keep them.
interface StoredRecord {
	readonly action: string;
	readonly outcome: string;
	readonly author: StoredAuthor;
}

describe("the trace's author", () => {
	let sso: FakeSso;
	let directory: FakeLdapRest;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let ada: ConsoleSession;
	let olga: ConsoleSession;
	let bridgeId = '';

	// What each record of the trace holds of its author, the oldest first, once the first `skip`
	// records, which earlier tests wrote, are left out.
	const readAuthors = async (skip = 0): Promise<StoredRecord[]> =>
		(await fetchStoredTraceAuthors(platform.databaseUrl)).slice(skip).map((record) => ({
			action: record.action,
			outcome: record.outcome,
			author: {
				kind: record.kind,
				application: record.application,
				role: record.role,
				subject: record.subject,
				email: record.email
			}
		}));
	const ask = async (session: ConsoleSession): Promise<Asked['connection']> => {
		const asked = await session.call('POST', `/organizations/${ORGANIZATION}/connections`, {
			role: 'partner'
		});
		expect(asked.status).toBe(201);
		const { connection } = asked.body as Asked;
		platform.logGuard.addCanary(new URL(connection.url).pathname.split('/').at(-1) ?? '');
		return connection;
	};

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		// Ada is a platform admin whom the directory lists as an admin of the organization too, and Olga
		// is its owner and no platform admin.
		directory.setDirectory([
			{
				id: ORGANIZATION,
				name: 'East',
				domain: 'east.example.test',
				users: [
					{ uid: 'olga', displayName: OLGA.name, mail: OLGA.email, role: 'owner' },
					{ uid: 'ada', displayName: ADA.name, mail: ADA.email, role: 'admin' }
				]
			}
		]);
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: 'east.example.test' }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email], ldapRest: directory }
		});
		const client = makeConsoleClient(platform, sso);
		ada = client.signIn(ADA);
		olga = client.signIn(OLGA);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		await directory?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('tells a platform admin of the console as one, though the directory lists them as an admin of the organization too', async () => {
		const created = await ada.call('POST', `/organizations/${ORGANIZATION}/bridge`, {
			serverName: 'east.example.test',
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.east.example.test'
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { bridge: { id: string } }).bridge.id;
		await signAgreement(platform, bridgeId);

		const connection = await ask(ada);

		expect(await readAuthors()).toEqual([
			{
				action: 'bridge.create',
				outcome: 'done',
				author: makeConsoleAuthor(ADA, 'platform-admin')
			},
			{ action: 'agreement.accept', outcome: 'done', author: COMMAND_LINE_AUTHOR },
			{
				action: 'connection.ask',
				outcome: 'done',
				author: makeConsoleAuthor(ADA, 'platform-admin')
			}
		]);
		expect(await fetchStoredConnectionAuthor(platform.databaseUrl, connection.id)).toEqual(
			makeConsoleAuthor(ADA, 'platform-admin')
		);
	}, 300_000);

	it('tells an organization admin of the console as one, and the command line as the application with no role and nobody', async () => {
		const before = (await readAuthors()).length;

		const connection = await ask(olga);
		const fromCommandLine = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {
			role: 'partner'
		});
		expect(fromCommandLine.status).toBe(201);
		const commandLineConnection = fromCommandLine.body as { id: string; url: string };
		platform.logGuard.addCanary(
			new URL(commandLineConnection.url).pathname.split('/').at(-1) ?? ''
		);

		expect(await readAuthors(before)).toEqual([
			{
				action: 'connection.ask',
				outcome: 'done',
				author: makeConsoleAuthor(OLGA, 'organization-admin')
			},
			{ action: 'connection.ask', outcome: 'done', author: COMMAND_LINE_AUTHOR }
		]);
		expect(await fetchStoredConnectionAuthor(platform.databaseUrl, connection.id)).toEqual(
			makeConsoleAuthor(OLGA, 'organization-admin')
		);
		expect(
			await fetchStoredConnectionAuthor(platform.databaseUrl, commandLineConnection.id)
		).toEqual(COMMAND_LINE_AUTHOR);
	}, 300_000);

	it('records the use of a connection URL under the whole author who asked for it', async () => {
		const connection = await ask(olga);
		const revoked = await olga.call(
			'DELETE',
			`/organizations/${ORGANIZATION}/connections/${connection.id}`
		);
		expect(revoked.status).toBe(200);
		const before = (await readAuthors()).length;

		const opened = await visit(connection.url);

		// A URL that was revoked is gone, and the page says so.
		expect(opened.status).toBe(410);
		expect(await readAuthors(before)).toEqual([
			{
				action: 'connection.use',
				outcome: 'failed',
				author: makeConsoleAuthor(OLGA, 'organization-admin')
			}
		]);
	}, 300_000);

	// The routes that make an author never write one of these, so that the tables' own checks are what
	// keeps a record, or a connection URL, from naming nobody, or a person that no application names.
	it.each(AUTHOR_CASES)(
		'$name, in the trace and in the connection URLs alike',
		async ({ author, refusedBy }) => {
			for (const table of ['trace', 'connections'] as const) {
				expect(await fetchAuthorRefusal(platform.databaseUrl, table, author, bridgeId)).toBe(
					refusedBy === null ? null : `${table}_${refusedBy}`
				);
			}
		},
		60_000
	);
});

// The development platform's records were written by a build that kept neither the application nor
// the role: they keep their author, and tell neither.
describe('the records written before the trace kept the application and the role', () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	beforeAll(async () => {
		sso = await startFakeSso();
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADA.email] },
			// The database holds what the build before wrote, as it was, when the platform starts.
			prepareDatabase: async (databaseUrl) => {
				await migrateUpTo(databaseUrl, '0006_connection_lifecycle', PLATFORM_MIGRATIONS);
				await saveEarlierTraceRecord(databaseUrl, {
					author: { kind: 'person', subject: EARLIER.subject ?? '', email: EARLIER.email },
					organizationId: ORGANIZATION,
					action: 'bridge.create',
					outcome: 'invalid'
				});
				await saveEarlierTraceRecord(databaseUrl, {
					author: { kind: 'command-line' },
					organizationId: ORGANIZATION,
					action: 'bridge.delete',
					outcome: 'not found'
				});
			}
		});
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('keep their author, and have neither an application nor a role', async () => {
		expect(await fetchStoredTraceAuthors(platform.databaseUrl)).toEqual([
			{
				action: 'bridge.create',
				outcome: 'invalid',
				kind: 'person',
				application: null,
				role: null,
				subject: EARLIER.subject,
				email: EARLIER.email
			},
			{
				action: 'bridge.delete',
				outcome: 'not found',
				kind: 'command-line',
				application: null,
				role: null,
				subject: null,
				email: null
			}
		]);
	});

	it("are told by the admin API and the console as they always were, whoever's they are", async () => {
		const expected = [
			{
				author: { kind: 'command-line' },
				organizationId: ORGANIZATION,
				action: 'bridge.delete',
				outcome: 'not found'
			},
			{
				author: { kind: 'person', subject: EARLIER.subject, email: EARLIER.email },
				organizationId: ORGANIZATION,
				action: 'bridge.create',
				outcome: 'invalid'
			}
		];
		const fromCommandLine = await platform.callApi('GET', '/trace');
		const fromConsole = await makeConsoleClient(platform, sso).signIn(ADA).call('GET', '/trace');

		for (const answer of [fromCommandLine, fromConsole]) {
			expect(answer.status).toBe(200);
			expect(
				(answer.body as { records: TraceAnswer[] }).records.map(
					({ author, organizationId, action, outcome }) => ({
						author,
						organizationId,
						action,
						outcome
					})
				)
			).toEqual(expected);
		}
	});

	it('leave a connection URL that a person asked for with their author as it was, and its use is recorded under it', async () => {
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: 'org-earlier',
			serverName: 'earlier.example.test',
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: 'https://chat.earlier.example.test'
		});
		expect(created.status).toBe(201);
		const token = 'earlier-connection-url-token-for-a-test-0123456789';
		platform.logGuard.addCanary(token);
		const connectionId = await saveEarlierConnection(platform.databaseUrl, {
			bridgeId: (created.body as { id: string }).id,
			token,
			person: { kind: 'person', subject: EARLIER.subject ?? '', email: EARLIER.email }
		});
		const revoked = await platform.callApi(
			'DELETE',
			`/bridges/${(created.body as { id: string }).id}/connections/${connectionId}`
		);
		expect(revoked.status).toBe(200);
		const before = (await fetchStoredTraceAuthors(platform.databaseUrl)).length;

		const opened = await visit(`${platform.publicUrl}/connect/${token}`);

		expect(opened.status).toBe(410);
		expect((await fetchStoredTraceAuthors(platform.databaseUrl)).slice(before)).toEqual([
			{
				action: 'connection.use',
				outcome: 'failed',
				kind: 'person',
				application: null,
				role: null,
				subject: EARLIER.subject,
				email: EARLIER.email
			}
		]);
	});
});
