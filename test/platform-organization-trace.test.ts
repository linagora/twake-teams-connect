import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication, type ApplicationAnswer } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization
} from './harness/fake-ldap-rest.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	clearTrace,
	COMMAND_LINE_AUTHOR,
	daysAgo,
	makeApplicationAuthor,
	makeConsoleAuthor,
	makeEarlierPersonAuthor,
	saveTraceRecords,
	type SeededAuthor,
	type SeededTarget,
	type SeededTraceRecord
} from './harness/trace-records.js';

// What Twake Pro reads of the trace of an organization: what an organization admin may be told of
// it. A person who acted as the organization's admin is told by their address and their name, and
// whoever else made a change, a platform admin, the command line or a person whose record does not
// say how they acted, is told as LINAGORA and nothing more. A failure has neither its step nor its
// reason, and no record of another organization is there. The records are written as the platform's
// tables keep them, since Twake Pro changes nothing of the platform yet.
const TWAKE_PRO_TOKEN = makeToken();
const APP_ID = '7b1e3f9a-5c2d-4e86-a0b4-3d9f6c8e1a57';

const ACME_HOME = {
	id: '6f2a1c64-0b5e-4a7d-9d41-1f3c8e5a7b20',
	name: 'Acme Industries',
	emailDomains: ['acme.example.com']
};
const STARK = {
	id: 'b83d5e07-92c1-4f6a-8a3e-5d7c1e9f0a42',
	name: 'Stark Partners',
	emailDomains: ['stark.example.com']
};
// A tenant that the bridge no longer holds, and a connection URL, which has no name.
const GONE_TENANT = 'c0ffee00-1111-4222-8333-444455556666';
const CONNECTION = '0b5c7e92-3d14-4a68-b9f1-6e8a2c4d7f03';
// What a failure says of why it failed, which no answer to Twake Pro may carry.
const FAILED_STEP = 'restart-of-the-bridge';
const FAILED_REASON = 'The bridge of acme did not answer its readiness probe, canary-5d1b7e';

// The people of the world. Adam administers acme and is a platform admin too: he acted from each
// side. Olga owns acme, and the directory no longer lists Leaver, who administered it. Lena is a
// platform admin who never administers acme, and Oldie acted before the trace kept how.
const ADAM = 'adam@acme.example.com';
const OLGA = 'olga@acme.example.com';
const LEAVER = 'leaver@acme.example.com';
const LENA = 'lena@linagora.example.com';
const OLDIE = 'oldie@acme.example.com';
const GUS = 'gus@globex.example.com';
const UMA = 'uma@umbrella.example.com';
const UNA = 'una@umbrella.example.com';

// The same two people as the single sign-on may write their addresses, in capitals: the trace keeps
// an address as it came, and the directory lists Adam so.
const ADAM_IN_CAPITALS = ADAM.toUpperCase();
const OLGA_IN_CAPITALS = OLGA.toUpperCase();
// The owner of Hooli, whom the directory stops listing while the platform still lets them in.
const HARRIET = 'harriet@hooli.example.com';

const DIRECTORY: readonly FakeOrganization[] = [
	{
		id: 'acme',
		name: 'Acme Industries',
		domain: 'acme.example.com',
		users: [
			{ uid: 'adam', displayName: 'Adam Admin', mail: ADAM_IN_CAPITALS, role: 'admin' },
			{ uid: 'olga', displayName: 'Olga Owner', mail: OLGA, role: 'owner' },
			{ uid: 'mia', displayName: 'Mia Member', mail: 'mia@acme.example.com', role: 'member' },
			{ uid: 'rob', displayName: 'Rob Brown', mail: 'rob@acme.example.com', role: 'member' }
		]
	},
	{
		id: 'globex',
		name: 'Globex Corporation',
		domain: 'globex.example.com',
		users: [{ uid: 'gus', displayName: 'Gus Owner', mail: GUS, role: 'owner' }]
	},
	{
		id: 'umbrella',
		name: 'Umbrella Corporation',
		domain: 'umbrella.example.com',
		users: [
			{ uid: 'uma', displayName: 'Uma Owner', mail: UMA, role: 'owner' },
			{ uid: 'una', displayName: 'Una Admin', mail: UNA, role: 'admin' },
			{ uid: 'ulf', displayName: 'Ulf Member', mail: 'ulf@umbrella.example.com', role: 'member' },
			{ uid: 'uli', displayName: 'Uli Member', mail: 'uli@umbrella.example.com', role: 'member' }
		]
	},
	{
		id: 'hooli',
		name: 'Hooli',
		domain: 'hooli.example.com',
		users: [
			{ uid: 'harriet', displayName: 'Harriet Owner', mail: HARRIET, role: 'owner' },
			{ uid: 'hal', displayName: 'Hal Member', mail: 'hal@hooli.example.com', role: 'member' }
		]
	},
	{
		id: 'vacant',
		name: 'Vacant Corporation',
		domain: 'vacant.example.com',
		users: [{ uid: 'vic', displayName: 'Vic Owner', mail: 'vic@vacant.example.com', role: 'owner' }]
	}
];

// What a page of the answer tells.
type Author =
	| { readonly kind: 'linagora' }
	| { readonly kind: 'person'; readonly address: string; readonly name: string | null };
interface Target {
	readonly kind: string;
	readonly id: string;
	readonly name: string | null;
	readonly change: string | null;
}
interface TracedRecord {
	readonly id: number;
	readonly at: string;
	readonly author: Author;
	readonly action: string;
	readonly targets: readonly Target[];
	readonly outcome: string;
}
interface TracePage {
	readonly directory: string;
	readonly records: readonly TracedRecord[];
	readonly next: number | null;
}
interface TracePeople {
	readonly directory: string;
	readonly people: readonly { readonly address: string; readonly name: string | null }[];
	readonly linagora: boolean;
}
interface Filters {
	readonly person?: string;
	readonly action?: string;
	readonly from?: string;
	readonly to?: string;
}

// A record as the tables keep it, and what an organization admin of its organization is told of it.
interface Seed {
	// What a test calls the record by, when it names one.
	readonly key?: string;
	readonly record: Omit<SeededTraceRecord, 'id'>;
	readonly author: Author;
	readonly targets: readonly Target[];
}

const BRIDGE_TARGET: SeededTarget = { kind: 'bridge', id: 'a1b2c3d4e5f6', change: null };
const EARLIER_COMMAND_LINE_AUTHOR: SeededAuthor = { ...COMMAND_LINE_AUTHOR, application: null };
const LINAGORA: Author = { kind: 'linagora' };
const ADAM_TOLD: Author = { kind: 'person', address: ADAM, name: 'Adam Admin' };
const OLGA_TOLD: Author = { kind: 'person', address: OLGA, name: 'Olga Owner' };
const LEAVER_TOLD: Author = { kind: 'person', address: LEAVER, name: null };

const ACME = 'acme';
// Acme's records hold an author of each of the nine combinations of kind, application and role that
// the tables' checks let in, so that no way of recording who acted is left out of the mask: the
// command line with and without its application, a person of an earlier build, and a person in each
// role through each of the console, Twake Pro and the Twake dashboard. Two records are of other
// organizations, and one of none.
const NAMED_RECORDS: readonly Seed[] = [
	{
		record: {
			at: daysAgo(40),
			author: COMMAND_LINE_AUTHOR,
			organizationId: ACME,
			action: 'bridge.create',
			targets: [{ kind: 'bridge', id: 'a1b2c3d4e5f6', change: 'added' }],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: []
	},
	{
		record: {
			at: daysAgo(39),
			author: makeConsoleAuthor(LENA, 'platform-admin'),
			organizationId: ACME,
			action: 'tenants.set',
			targets: [BRIDGE_TARGET, { kind: 'tenant', id: ACME_HOME.id, change: 'changed' }],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: [{ kind: 'tenant', id: ACME_HOME.id, name: ACME_HOME.name, change: 'changed' }]
	},
	// A person whom an earlier build recorded, with neither the application nor the role: most of
	// what the platform kept before it wrote them is a platform admin's change in the console.
	{
		key: 'an-earlier-person',
		record: {
			at: daysAgo(30),
			author: makeEarlierPersonAuthor(OLDIE),
			organizationId: ACME,
			action: 'allowlist.set',
			targets: [{ kind: 'matrix-user', id: '@mia:acme.example.com', change: 'added' }],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: [
			{ kind: 'matrix-user', id: '@mia:acme.example.com', name: 'Mia Member', change: 'added' }
		]
	},
	{
		key: 'adam-uses-a-connection',
		record: {
			at: daysAgo(20),
			author: makeApplicationAuthor('twake-pro', ADAM, 'organization-admin'),
			organizationId: ACME,
			action: 'connection.use',
			targets: [
				BRIDGE_TARGET,
				{ kind: 'tenant', id: STARK.id, change: 'added' },
				{ kind: 'connection', id: CONNECTION, change: 'removed' }
			],
			outcome: 'done'
		},
		author: ADAM_TOLD,
		targets: [
			{ kind: 'tenant', id: STARK.id, name: STARK.name, change: 'added' },
			{ kind: 'connection', id: CONNECTION, name: null, change: 'removed' }
		]
	},
	// Adam, as a platform admin, whom the console records with the address as the single sign-on gave
	// it, in capitals.
	{
		key: 'adam-as-platform-admin',
		record: {
			at: daysAgo(19),
			author: makeConsoleAuthor(ADAM_IN_CAPITALS, 'platform-admin'),
			organizationId: ACME,
			action: 'allowlist.set',
			targets: [
				BRIDGE_TARGET,
				{ kind: 'matrix-user', id: '@rob:acme.example.com', change: 'added' }
			],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: [
			{ kind: 'matrix-user', id: '@rob:acme.example.com', name: 'Rob Brown', change: 'added' }
		]
	},
	{
		key: 'olga-edits-the-allowlist',
		record: {
			at: daysAgo(18),
			author: makeApplicationAuthor('twake-pro', OLGA, 'organization-admin'),
			organizationId: ACME,
			action: 'allowlist.set',
			targets: [
				BRIDGE_TARGET,
				{ kind: 'matrix-user', id: '@mia:acme.example.com', change: 'changed' },
				{ kind: 'matrix-user', id: '@leaver:acme.example.com', change: 'removed' }
			],
			outcome: 'done'
		},
		author: OLGA_TOLD,
		targets: [
			{ kind: 'matrix-user', id: '@mia:acme.example.com', name: 'Mia Member', change: 'changed' },
			{ kind: 'matrix-user', id: '@leaver:acme.example.com', name: null, change: 'removed' }
		]
	},
	// An organization admin whom the directory no longer lists, who removed a tenant that the bridge
	// no longer holds.
	{
		key: 'leaver-removes-a-tenant',
		record: {
			at: daysAgo(17),
			author: makeConsoleAuthor(LEAVER, 'organization-admin'),
			organizationId: ACME,
			action: 'tenants.set',
			targets: [BRIDGE_TARGET, { kind: 'tenant', id: GONE_TENANT, change: 'removed' }],
			outcome: 'done'
		},
		author: LEAVER_TOLD,
		targets: [{ kind: 'tenant', id: GONE_TENANT, name: null, change: 'removed' }]
	},
	{
		key: 'a-failure',
		record: {
			at: daysAgo(16),
			author: makeApplicationAuthor('dashboard', LENA, 'platform-admin'),
			organizationId: ACME,
			action: 'tenants.set',
			targets: [BRIDGE_TARGET],
			outcome: 'failed',
			step: FAILED_STEP,
			reason: FAILED_REASON
		},
		author: LINAGORA,
		targets: []
	},
	// A record of another organization, and one of none.
	{
		key: 'a-record-of-globex',
		record: {
			at: daysAgo(15),
			author: makeApplicationAuthor('twake-pro', GUS, 'organization-admin'),
			organizationId: 'globex',
			action: 'connection.ask',
			targets: [{ kind: 'connection', id: CONNECTION, change: 'added' }],
			outcome: 'done'
		},
		author: { kind: 'person', address: GUS, name: 'Gus Owner' },
		targets: [{ kind: 'connection', id: CONNECTION, name: null, change: 'added' }]
	},
	{
		record: {
			at: daysAgo(14),
			author: makeConsoleAuthor(LENA, 'platform-admin'),
			organizationId: 'globex',
			action: 'tenants.set',
			outcome: 'done'
		},
		author: LINAGORA,
		targets: []
	},
	{
		record: {
			at: daysAgo(13),
			author: COMMAND_LINE_AUTHOR,
			organizationId: null,
			action: 'bridge.create',
			outcome: 'invalid'
		},
		author: LINAGORA,
		targets: []
	},
	{
		record: {
			at: daysAgo(12),
			author: makeApplicationAuthor('twake-pro', OLGA, 'organization-admin'),
			organizationId: ACME,
			action: 'connection.ask',
			targets: [{ kind: 'connection', id: CONNECTION, change: 'added' }],
			outcome: 'done'
		},
		author: OLGA_TOLD,
		targets: [{ kind: 'connection', id: CONNECTION, name: null, change: 'added' }]
	},
	// Combinations that no interface writes and the tables allow: an application alone does not tell
	// a person, and nor does a role that an application that never lets a call in as an organization
	// admin gives.
	{
		record: {
			at: daysAgo(11),
			author: makeApplicationAuthor('twake-pro', LENA, 'platform-admin'),
			organizationId: ACME,
			action: 'allowlist.set',
			outcome: 'done'
		},
		author: LINAGORA,
		targets: []
	},
	{
		record: {
			at: daysAgo(10),
			author: makeApplicationAuthor('dashboard', GUS, 'organization-admin'),
			organizationId: ACME,
			action: 'allowlist.set',
			outcome: 'done'
		},
		author: LINAGORA,
		targets: []
	},
	{
		key: 'adam-again',
		record: {
			at: daysAgo(9),
			author: makeApplicationAuthor('twake-pro', ADAM, 'organization-admin'),
			organizationId: ACME,
			action: 'allowlist.set',
			outcome: 'not running'
		},
		author: ADAM_TOLD,
		targets: []
	},
	// The command line as an earlier build recorded it, with no application.
	{
		key: 'an-earlier-command-line',
		record: {
			at: daysAgo(8),
			author: EARLIER_COMMAND_LINE_AUTHOR,
			organizationId: ACME,
			action: 'tenants.set',
			outcome: 'done'
		},
		author: LINAGORA,
		targets: []
	},
	// Olga again, whose address the console wrote in capitals: she is the same person.
	{
		record: {
			at: daysAgo(7),
			author: makeConsoleAuthor(OLGA_IN_CAPITALS, 'organization-admin'),
			organizationId: ACME,
			action: 'connection.ask',
			targets: [{ kind: 'connection', id: CONNECTION, change: 'added' }],
			outcome: 'done'
		},
		author: OLGA_TOLD,
		targets: [{ kind: 'connection', id: CONNECTION, name: null, change: 'added' }]
	},
	// Two people whom an earlier build recorded and who administer the organization today: the
	// record cannot tell the side they acted from, so it tells neither, whatever the directory says
	// of their address now.
	{
		key: 'an-earlier-owner',
		record: {
			at: daysAgo(60),
			author: makeEarlierPersonAuthor(OLGA),
			organizationId: ACME,
			action: 'tenants.set',
			targets: [BRIDGE_TARGET, { kind: 'tenant', id: ACME_HOME.id, change: 'changed' }],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: [{ kind: 'tenant', id: ACME_HOME.id, name: ACME_HOME.name, change: 'changed' }]
	},
	{
		key: 'an-earlier-platform-admin-who-administers',
		record: {
			at: daysAgo(59),
			author: makeEarlierPersonAuthor(ADAM),
			organizationId: ACME,
			action: 'allowlist.set',
			targets: [
				BRIDGE_TARGET,
				{ kind: 'matrix-user', id: '@rob:acme.example.com', change: 'removed' }
			],
			outcome: 'done'
		},
		author: LINAGORA,
		targets: [
			{ kind: 'matrix-user', id: '@rob:acme.example.com', name: 'Rob Brown', change: 'removed' }
		]
	}
];
// Enough older records of acme for a page of the default size to leave one behind.
const OLDER_RECORDS: readonly Seed[] = Array.from({ length: 52 }, (_, index) => ({
	record: {
		at: daysAgo(200 - index),
		author: COMMAND_LINE_AUTHOR,
		organizationId: ACME,
		action: 'allowlist.set',
		outcome: 'done'
	},
	author: LINAGORA,
	targets: []
}));
// What two admins of Umbrella did, the older through Twake Pro and the newer through the console,
// whom the directory is asked about while it goes out of order: the answers it gave for the older
// are kept when it does, and those for the newer are not.
const UMBRELLA_RECORDS: readonly Seed[] = [
	{
		record: {
			at: daysAgo(6),
			author: makeApplicationAuthor('twake-pro', UMA, 'organization-admin'),
			organizationId: 'umbrella',
			action: 'allowlist.set',
			targets: [{ kind: 'matrix-user', id: '@ulf:umbrella.example.com', change: 'added' }],
			outcome: 'done'
		},
		author: { kind: 'person', address: UMA, name: 'Uma Owner' },
		targets: [
			{ kind: 'matrix-user', id: '@ulf:umbrella.example.com', name: 'Ulf Member', change: 'added' }
		]
	},
	{
		record: {
			at: daysAgo(5),
			author: makeConsoleAuthor(UNA, 'organization-admin'),
			organizationId: 'umbrella',
			action: 'allowlist.set',
			targets: [{ kind: 'matrix-user', id: '@uli:umbrella.example.com', change: 'added' }],
			outcome: 'done'
		},
		author: { kind: 'person', address: UNA, name: 'Una Admin' },
		targets: [
			{ kind: 'matrix-user', id: '@uli:umbrella.example.com', name: 'Uli Member', change: 'added' }
		]
	}
];
// What the owner of Hooli did, whom the directory knows until a test makes it forget the
// organization: it names no one of them then, since it does not know whom to ask.
const HOOLI_RECORDS: readonly Seed[] = [
	{
		record: {
			at: daysAgo(4),
			author: makeApplicationAuthor('twake-pro', HARRIET, 'organization-admin'),
			organizationId: 'hooli',
			action: 'allowlist.set',
			targets: [{ kind: 'matrix-user', id: '@hal:hooli.example.com', change: 'added' }],
			outcome: 'done'
		},
		author: { kind: 'person', address: HARRIET, name: 'Harriet Owner' },
		targets: [
			{ kind: 'matrix-user', id: '@hal:hooli.example.com', name: 'Hal Member', change: 'added' }
		]
	}
];

describe("what Twake Pro reads of an organization's trace", () => {
	let directory: FakeLdapRest;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// Each record of the world as it was written, with the id the database gave it.
	let world: (Seed & { readonly id: number })[] = [];

	const callTwakePro = (actor: string, path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			actor: encodeURIComponent(actor)
		});
	const readPage = async (query = '', organization = ACME, actor = OLGA): Promise<TracePage> => {
		const answer = await callTwakePro(actor, `/organizations/${organization}/trace${query}`);
		expect(answer.status).toBe(200);
		return answer.body as TracePage;
	};
	const readPeople = async (organization = ACME, actor = OLGA): Promise<TracePeople> => {
		const answer = await callTwakePro(actor, `/organizations/${organization}/trace/people`);
		expect(answer.status).toBe(200);
		return answer.body as TracePeople;
	};
	const makeQuery = (filters: Filters, extra: Record<string, string> = {}): string => {
		const query = new URLSearchParams(extra);
		for (const [name, value] of Object.entries(filters)) {
			if (value !== undefined) query.set(name, value);
		}
		return `?${query.toString()}`;
	};
	// The records of every page, page after page, each as long as the limit but the last.
	const readEveryPage = async (filters: Filters, limit = 3): Promise<number[]> => {
		const ids: number[] = [];
		let before: number | null = null;
		do {
			const page: TracePage = await readPage(
				makeQuery(filters, {
					limit: String(limit),
					...(before === null ? {} : { before: String(before) })
				})
			);
			if (page.next !== null) expect(page.records).toHaveLength(limit);
			ids.push(...page.records.map(({ id }) => id));
			before = page.next;
		} while (before !== null);
		return ids;
	};
	// The records of an organization, newest first, as the trace orders them.
	const recordsOf = (organizationId: string) =>
		world.filter(({ record }) => record.organizationId === organizationId).toReversed();
	// What a record is told as, with the names that the directory and the bridge give.
	const toTold = ({
		id,
		record,
		author,
		targets
	}: Seed & { readonly id: number }): TracedRecord => ({
		id,
		at: record.at.toISOString(),
		author,
		action: record.action,
		targets,
		outcome: record.outcome
	});
	// The same, as it is told while the directory does not answer: the people by their address and
	// their account, whatever they were named before.
	const toToldUnnamed = (seed: Seed & { readonly id: number }): TracedRecord => {
		const told = toTold(seed);
		return {
			...told,
			author: told.author.kind === 'person' ? { ...told.author, name: null } : told.author,
			targets: told.targets.map((target) =>
				target.kind === 'matrix-user' ? { ...target, name: null } : target
			)
		};
	};
	const named = (key: string): Seed & { readonly id: number } => {
		const seed = world.find((candidate) => candidate.key === key);
		if (seed === undefined) throw new Error(`The world holds no record called ${key}`);
		return seed;
	};
	const isKept = (seed: Seed, filters: Filters): boolean => {
		const { author, record } = seed;
		if (filters.person !== undefined) {
			const isPerson =
				filters.person === 'linagora'
					? author.kind === 'linagora'
					: author.kind === 'person' && author.address === filters.person.toLowerCase();
			if (!isPerson) return false;
		}
		if (filters.action !== undefined && record.action !== filters.action) return false;
		if (filters.from !== undefined && record.at.getTime() < Date.parse(filters.from)) return false;
		return filters.to === undefined || record.at.getTime() < Date.parse(filters.to);
	};
	const expectEveryPageToKeep = async (filters: Filters, isEmpty = false): Promise<void> => {
		const expected = recordsOf(ACME)
			.filter((seed) => isKept(seed, filters))
			.map(({ id }) => id);

		expect(await readEveryPage(filters), JSON.stringify(filters)).toEqual(expected);
		expect(expected.length === 0, JSON.stringify(filters)).toBe(isEmpty);
	};

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([['acme', { chartVersion: CHART_VERSION, domain: 'acme.example.com' }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN,
				BRIDGE_MICROSOFT_CLIENT_ID: APP_ID,
				ORGANIZATIONS_HOMESERVER_URL_PATTERN:
					'http://chat-org-{organization}-twake-synapse.saas-a.svc:8008',
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: 'https://chat.{domain}',
				LDAP_REST_URL: directory.url,
				LDAP_REST_SERVICE_ID: directory.serviceId,
				LDAP_REST_HMAC_SECRET: directory.secret,
				// What the directory said of a person is kept for as long as it may be, so that a run on a
				// slow machine reads a person it has listed as before, and a test that takes it out of
				// order shows what a person it has not been asked about gets.
				LDAP_REST_CACHE_SECONDS: '300'
			}
		});
		for (const secret of [TWAKE_PRO_TOKEN, directory.secret, ...directory.secrets]) {
			platform.logGuard.addCanary(secret);
		}
		platform.logGuard.addCanary(FAILED_REASON);
		// The logs hold ids and no address, whoever it is the address of.
		for (const address of [ADAM, OLGA, LEAVER, LENA, OLDIE, GUS, UMA, UNA]) {
			platform.logGuard.addCanary(address);
		}

		// A bridge that holds a home tenant and a partner's, whose creation the trace records: the world
		// starts from a trace that holds only what it writes.
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ACME,
			serverName: 'acme.example.com',
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.acme.example.com',
			tenants: { home: ACME_HOME, partners: [STARK] }
		});
		expect(created.status).toBe(201);
		await clearTrace(platform.databaseUrl);
		const seeds = [...OLDER_RECORDS, ...NAMED_RECORDS, ...UMBRELLA_RECORDS, ...HOOLI_RECORDS];
		const ids = await saveTraceRecords(
			platform.databaseUrl,
			seeds.map(({ record }) => record)
		);
		world = seeds.map((seed, index) => ({ ...seed, id: ids[index] ?? 0 }));
	}, 600_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		await directory?.close();
		expect(failures).toEqual([]);
	});

	describe('the records', () => {
		it("tells an organization's changes newest first, an organization admin by their address and name and anyone else as LINAGORA, with the names of what they touched", async () => {
			const page = await readPage('?limit=200');

			expect(page.directory).toBe('available');
			expect(page.next).toBeNull();
			expect(page.records).toEqual(recordsOf(ACME).map(toTold));
		});

		it('tells a failure as an outcome alone, with no step and no reason, and no organization or application', async () => {
			const page = await readPage('?limit=200');

			const failure = page.records.find(({ outcome }) => outcome === 'failed');
			expect(failure).toEqual({
				id: named('a-failure').id,
				at: named('a-failure').record.at.toISOString(),
				author: LINAGORA,
				action: 'tenants.set',
				targets: [],
				outcome: 'failed'
			});
			for (const record of page.records) {
				expect(Object.keys(record).toSorted()).toEqual([
					'action',
					'at',
					'author',
					'id',
					'outcome',
					'targets'
				]);
			}
		});

		it('is 50 records by default, and the next page begins after the last of the page', async () => {
			const first = await readPage();

			expect(first.records.map(({ id }) => id)).toEqual(
				recordsOf(ACME)
					.slice(0, 50)
					.map(({ id }) => id)
			);
			expect(first.next).toBe(first.records.at(-1)?.id);
			const second = await readPage(`?before=${String(first.next)}`);
			expect(second.records.map(({ id }) => id)).toEqual(
				recordsOf(ACME)
					.slice(50)
					.map(({ id }) => id)
			);
			expect(second.next).toBeNull();
		});

		it('tells the bridge among no target, since an organization has one', async () => {
			const page = await readPage('?limit=200');

			const kinds = new Set(page.records.flatMap(({ targets }) => targets.map(({ kind }) => kind)));
			expect([...kinds].toSorted()).toEqual(['connection', 'matrix-user', 'tenant']);
		});

		it('tells a tenant by its name while the bridge holds it and by its id once it does not, a person by their name while the directory lists them and by their account once it does not, and a connection by its id', async () => {
			const page = await readPage('?limit=200');

			const targetsOf = (key: string) =>
				page.records.find(({ id }) => id === named(key).id)?.targets;
			expect(targetsOf('adam-uses-a-connection')).toEqual([
				{ kind: 'tenant', id: STARK.id, name: 'Stark Partners', change: 'added' },
				{ kind: 'connection', id: CONNECTION, name: null, change: 'removed' }
			]);
			expect(targetsOf('olga-edits-the-allowlist')).toEqual([
				{ kind: 'matrix-user', id: '@mia:acme.example.com', name: 'Mia Member', change: 'changed' },
				{ kind: 'matrix-user', id: '@leaver:acme.example.com', name: null, change: 'removed' }
			]);
			expect(targetsOf('leaver-removes-a-tenant')).toEqual([
				{ kind: 'tenant', id: GONE_TENANT, name: null, change: 'removed' }
			]);
			expect(
				page.records.find(({ id }) => id === named('leaver-removes-a-tenant').id)?.author
			).toEqual({
				kind: 'person',
				address: LEAVER,
				name: null
			});
		});
	});

	describe('what stays hidden', () => {
		const QUERIES = [
			'?limit=200',
			`?limit=200&person=${LENA}`,
			`?limit=200&person=${OLDIE}`,
			`?limit=200&person=${GUS}`,
			'?limit=200&person=linagora',
			`?limit=200&person=${ADAM}`,
			'?limit=200&action=tenants.set',
			'?limit=200&action=allowlist.set',
			'?limit=1',
			`?limit=200&before=${Number.MAX_SAFE_INTEGER}`
		];

		it('holds no platform admin, no command line, no earlier build and no application, and no failure step or reason, in any answer, whatever the filter', async () => {
			const answers = [
				...(await Promise.all(
					QUERIES.map((query) => callTwakePro(OLGA, `/organizations/acme/trace${query}`))
				)),
				await callTwakePro(OLGA, '/organizations/acme/trace/people')
			];

			for (const answer of answers) {
				expect(answer.status).toBe(200);
				const text = JSON.stringify(answer.body);
				for (const hidden of [
					LENA,
					OLDIE,
					GUS,
					FAILED_STEP,
					FAILED_REASON,
					'platform-admin',
					'organization-admin',
					'command-line',
					'console',
					'dashboard',
					'twake-pro',
					'organizationId'
				]) {
					expect(text, hidden).not.toContain(hidden);
				}
			}
		});

		it('tells a person who is a platform admin and administers the organization only for what they did as its admin', async () => {
			const page = await readPage('?limit=200');

			const asPlatformAdmin = page.records.find(
				({ id }) => id === named('adam-as-platform-admin').id
			);
			expect(asPlatformAdmin?.author).toEqual(LINAGORA);
			const adams = page.records.filter(
				({ author }) => author.kind === 'person' && author.address === ADAM
			);
			expect(adams.map(({ id }) => id)).toEqual([
				named('adam-again').id,
				named('adam-uses-a-connection').id
			]);
			expect(JSON.stringify(asPlatformAdmin)).not.toContain('Adam');
		});

		it('tells a record that does not say how its author acted as LINAGORA whether a person made it, even one who administers the organization today, or the command line', async () => {
			const keys = [
				'an-earlier-person',
				'an-earlier-owner',
				'an-earlier-platform-admin-who-administers',
				'an-earlier-command-line'
			];
			const page = await readPage('?limit=200');

			for (const key of keys) {
				const record = page.records.find(({ id }) => id === named(key).id);
				expect([key, record?.author]).toEqual([key, LINAGORA]);
			}
			// A filter by LINAGORA keeps them, a filter by their address does not, and the list of the
			// people does not offer the person of such a record.
			expect(await readEveryPage({ person: 'linagora' })).toEqual(
				expect.arrayContaining(keys.map((key) => named(key).id))
			);
			for (const person of [OLDIE, OLGA, ADAM]) {
				const kept = await readEveryPage({ person });
				for (const key of keys) expect(kept, `${person} ${key}`).not.toContain(named(key).id);
			}
			const { people } = await readPeople();
			expect(people.map(({ address }) => address)).not.toContain(OLDIE);
		});

		it('keeps, for a filter by that person, only what they did as the admin, and for LINAGORA what they did as a platform admin', async () => {
			await expectEveryPageToKeep({ person: ADAM });
			await expectEveryPageToKeep({ person: ADAM_IN_CAPITALS });
			// Whatever the capitals the console wrote his address in as a platform admin, it is what he did
			// as the organization's admin that his address keeps.
			expect(await readEveryPage({ person: ADAM })).toEqual([
				named('adam-again').id,
				named('adam-uses-a-connection').id
			]);
			expect(await readEveryPage({ person: 'linagora' })).toContain(
				named('adam-as-platform-admin').id
			);
			await expectEveryPageToKeep({ person: 'linagora' });
		});

		it("answers a filter by a platform admin's address, and by that of a person whom their record does not tell, as a filter by someone who never acted", async () => {
			const never = await callTwakePro(
				OLGA,
				'/organizations/acme/trace?person=nobody%40example.com'
			);

			expect(never.status).toBe(200);
			expect(never.body).toEqual({ directory: 'available', records: [], next: null });
			// A platform admin, a person of an earlier build, an admin of another organization, and a
			// member of the organization who never acted.
			for (const hidden of [LENA, OLDIE, GUS, 'rob@acme.example.com']) {
				const answer = await callTwakePro(
					OLGA,
					`/organizations/acme/trace?person=${encodeURIComponent(hidden)}`
				);
				expect(answer.status, hidden).toBe(never.status);
				expect(answer.body, hidden).toEqual(never.body);
			}
			// The same with every other filter, and a page that is asked for.
			for (const more of ['&action=tenants.set', '&limit=1', '&from=2020-01-01T00:00:00Z']) {
				const hiddenAnswer = await callTwakePro(
					OLGA,
					`/organizations/acme/trace?person=${encodeURIComponent(LENA)}${more}`
				);
				const neverAnswer = await callTwakePro(
					OLGA,
					`/organizations/acme/trace?person=nobody%40example.com${more}`
				);
				expect([more, hiddenAnswer.status, hiddenAnswer.body]).toEqual([
					more,
					neverAnswer.status,
					neverAnswer.body
				]);
			}
		});

		it('offers each organization admin who acted, once, and LINAGORA once, and no one else', async () => {
			// The trace writes Olga's address in two ways, and Adam's as a platform admin in capitals.
			const people = await readPeople();

			expect(people).toEqual({
				directory: 'available',
				people: [
					{ address: ADAM, name: 'Adam Admin' },
					{ address: LEAVER, name: null },
					{ address: OLGA, name: 'Olga Owner' }
				],
				linagora: true
			});
		});

		it('offers the people of its own organization: an admin who acted and LINAGORA, an admin alone, and none', async () => {
			expect(await readPeople('globex', GUS)).toEqual({
				directory: 'available',
				people: [{ address: GUS, name: 'Gus Owner' }],
				linagora: true
			});
			expect(await readPeople('vacant', 'vic@vacant.example.com')).toEqual({
				directory: 'available',
				people: [],
				linagora: false
			});
		});
	});

	describe('the filters', () => {
		it('keeps the records of a person by their address, whatever its capitals, and of LINAGORA, page after page', async () => {
			await expectEveryPageToKeep({ person: OLGA });
			await expectEveryPageToKeep({ person: 'OLGA@Acme.Example.COM' });
			await expectEveryPageToKeep({ person: LEAVER });
			await expectEveryPageToKeep({ person: 'linagora' });
		});

		it('keeps the records of an action, page after page', async () => {
			await expectEveryPageToKeep({ action: 'allowlist.set' });
			await expectEveryPageToKeep({ action: 'connection.use' });
			await expectEveryPageToKeep({ action: 'bridge.delete' }, true);
		});

		it('keeps the records that every filter keeps, and a period by its start and not its end', async () => {
			const from = named('adam-uses-a-connection').record.at.toISOString();
			const to = named('a-record-of-globex').record.at.toISOString();

			await expectEveryPageToKeep({ person: OLGA, action: 'allowlist.set' });
			await expectEveryPageToKeep({ person: 'linagora', action: 'tenants.set' });
			await expectEveryPageToKeep({ from });
			await expectEveryPageToKeep({ to });
			await expectEveryPageToKeep({ from, to });
			await expectEveryPageToKeep({ person: 'linagora', from, to });
			await expectEveryPageToKeep({ from: to, to: from }, true);
			expect(await readEveryPage({ from })).toContain(named('adam-uses-a-connection').id);
			expect(await readEveryPage({ to: from })).not.toContain(named('adam-uses-a-connection').id);
		});

		it('refuses a filter it does not know, one it does not have for an organization, a word it does not know, and an instant that tells no offset, and tells nothing of the query', async () => {
			const refused = [
				'?unknown=1',
				'?organization=acme',
				'?organization=globex',
				'?outcome=done',
				'?outcome=failed',
				'?person=nobody',
				'?person=',
				'?person=command-line',
				'?person=Linagora',
				'?person=LINAGORA',
				`?person=${ADAM}&person=${OLGA}`,
				'?action=allowlist',
				'?action=',
				'?from=2026-12-18',
				'?from=2026-12-18T10:20:00',
				'?to=2026-12-18T10:20',
				'?limit=0',
				'?limit=201',
				'?limit=ten',
				'?before=0',
				'?before=next'
			];

			for (const query of refused) {
				const answer = await callTwakePro(OLGA, `/organizations/acme/trace${query}`);
				expect([query, answer.status, answer.body]).toEqual([query, 400, { error: 'invalid' }]);
			}
		});

		it('refuses a parameter of the list of people', async () => {
			for (const query of ['?limit=1', '?person=linagora', '?organization=acme']) {
				const answer = await callTwakePro(OLGA, `/organizations/acme/trace/people${query}`);
				expect([query, answer.status, answer.body]).toEqual([query, 400, { error: 'invalid' }]);
			}
		});
	});

	describe('the organization', () => {
		it('holds no record of another organization or of none, whatever the page, and tells each organization its own', async () => {
			const everyId = [
				...(await readEveryPage({}, 7)),
				...(await readEveryPage({ person: 'linagora' }, 5)),
				...(await readEveryPage({ action: 'tenants.set' }, 1))
			];

			const others = world
				.filter(({ record }) => record.organizationId !== ACME)
				.map(({ id }) => id);
			expect(others.length).toBeGreaterThan(0);
			for (const id of others) expect(everyId).not.toContain(id);
			// A cursor that stands right after, or on, a record of another organization.
			for (const before of others.flatMap((id) => [id, id + 1])) {
				const page = await readPage(`?limit=200&before=${String(before)}`);
				expect(
					page.records.map(({ id }) => id),
					String(before)
				).toEqual(
					recordsOf(ACME)
						.filter(({ id }) => id < before)
						.map(({ id }) => id)
				);
			}

			const globex = await readPage('?limit=200', 'globex', GUS);
			expect(globex.records.map(({ id }) => id)).toEqual(recordsOf('globex').map(({ id }) => id));
			expect(globex.records.map(({ author }) => author)).toEqual([
				LINAGORA,
				{ kind: 'person', address: GUS, name: 'Gus Owner' }
			]);
		});

		it('is read only by those who administer the organization', async () => {
			const answer = await callTwakePro(GUS, '/organizations/acme/trace');

			expect([answer.status, answer.body]).toEqual([403, { error: 'forbidden' }]);
			const people = await callTwakePro(GUS, '/organizations/acme/trace/people');
			expect([people.status, people.body]).toEqual([403, { error: 'forbidden' }]);
		});

		it('answers with no records for an organization whose trace is empty', async () => {
			const answer = await callTwakePro('vic@vacant.example.com', '/organizations/vacant/trace');

			expect([answer.status, answer.body]).toEqual([
				200,
				{ directory: 'available', records: [], next: null }
			]);
		});
	});

	describe('the directory', () => {
		it('is told out of order, with no name at all, even for those it named just before, and the trace still answers', async () => {
			// What the directory says of the older record's people is kept, and of the newer's is not, so
			// that the page that holds both has some of its names and fails for the others. Uma is let in by
			// what the directory said of her before it went.
			const [newer, older] = recordsOf('umbrella');
			if (newer === undefined || older === undefined) throw new Error('The world holds no record');
			expect(await readPage(`?before=${String(newer.id)}`, 'umbrella', UMA)).toEqual({
				directory: 'available',
				records: [toTold(older)],
				next: null
			});
			directory.setAvailable(false);
			try {
				const page = await callTwakePro(UMA, '/organizations/umbrella/trace');
				const people = await callTwakePro(UMA, '/organizations/umbrella/trace/people');

				expect([page.status, page.body]).toEqual([
					200,
					{
						directory: 'unavailable',
						records: [toToldUnnamed(newer), toToldUnnamed(older)],
						next: null
					}
				]);
				expect([people.status, people.body]).toEqual([
					200,
					{
						directory: 'unavailable',
						people: [
							{ address: UMA, name: null },
							{ address: UNA, name: null }
						],
						linagora: false
					}
				]);
			} finally {
				directory.setAvailable(true);
			}
		});

		it('names them again once it answers', async () => {
			expect(await readPage('', 'umbrella', UMA)).toEqual({
				directory: 'available',
				records: recordsOf('umbrella').map(toTold),
				next: null
			});
			expect(await readPeople('umbrella', UMA)).toEqual({
				directory: 'available',
				people: [
					{ address: UMA, name: 'Uma Owner' },
					{ address: UNA, name: 'Una Admin' }
				],
				linagora: false
			});
		});

		it('tells that it knows no organization of the directory when it does not list it any more, and names no one', async () => {
			const [record] = recordsOf('hooli');
			if (record === undefined) throw new Error('The world holds no record');
			// Harriet is let in by what the directory said of her before it forgot Hooli, and a page with no
			// record asks it for no name, which it would keep.
			expect(await readPage('?action=bridge.delete', 'hooli', HARRIET)).toEqual({
				directory: 'available',
				records: [],
				next: null
			});
			directory.setDirectory(DIRECTORY.filter(({ id }) => id !== 'hooli'));
			try {
				const page = await callTwakePro(HARRIET, '/organizations/hooli/trace');
				const people = await callTwakePro(HARRIET, '/organizations/hooli/trace/people');

				expect([page.status, page.body]).toEqual([
					200,
					{ directory: 'unknown', records: [toToldUnnamed(record)], next: null }
				]);
				expect([people.status, people.body]).toEqual([
					200,
					{
						directory: 'unknown',
						people: [{ address: HARRIET, name: null }],
						linagora: false
					}
				]);
			} finally {
				directory.setDirectory(DIRECTORY);
			}
		});

		it('has never been asked about anyone whom the mask tells as LINAGORA', async () => {
			// A page that tells every record of Acme, whatever the tests that ran before.
			await readPage('?limit=200');
			const searches = directory.requests.map(({ query }) => query.search ?? '');

			// It was asked about the organization's admins whom the pages tell, and not about the
			// platform admins and the people of an earlier build whom they hide.
			expect(searches).toContain(ADAM);
			for (const hidden of [LENA, OLDIE]) {
				expect(
					searches.filter((search) => search.includes(hidden)),
					hidden
				).toEqual([]);
			}
		});
	});
});
