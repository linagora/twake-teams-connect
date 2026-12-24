import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication, type ApplicationAnswer } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import {
	makeConsoleClient,
	type ConsoleAnswer,
	type ConsoleSession
} from './harness/console-client.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization,
	type FakeRole
} from './harness/fake-ldap-rest.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makeTestMonths, saveCopiedLinkPeriods } from './harness/link-periods.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

// What the platform's three reads of Twake Workplace's directory do for a person past the 1000th of
// an organization (#371): the admins whom Twake Pro and the console let in, the people whom a
// statement names, and the people whom the allowlist's search finds.
//
// ldap-rest searches an organization's whole branch in OpenLDAP and pages what it finds in memory
// (`UserManager.listUsers` of twake-ldap-rest 0.9.8, linagora/twake-workplace-private at 87ecd7445,
// read 2026-12-24). Where the OpenLDAP account it binds as has a size limit, a listing of more
// people than the limit fails whatever page it asks for: ldap-rest answers 500, and cuts nothing.
// The development platform has no such limit (read on its cluster, 2026-12-24): OpenLDAP sets none,
// and ldap-rest binds as its root account, which a size limit never applies to. The fake of
// ldap-rest holds the limit of an account that is not the root's (`setEntryLimit`), 1000 as
// `openldap/init/40-sizelimit.sh` of twake-workplace-private sets it for its compose stack.
//
// The first group is the platform past that limit. A test that is marked `it.fails` is red on
// purpose: it says what the platform should do, which the second group, where nothing stops the
// reads, shows that it does. Once #371 is fixed, vitest reports such a test as passing where it
// expected a failure: it becomes a plain `it`.
const SIZE_LIMIT = 1000;
const PEOPLE = 1200;
const TWAKE_PRO_TOKEN = makeToken();
const MONTHS = makeTestMonths();
const PLATFORM_ADMIN: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };

// A search that every person of the organization matches, by the display name they all start with.
const BROAD_SEARCH = 'person';
// How many people the console's search lists in a page.
const SEARCH_PAGE_SIZE = 10;

// An organization of 1200 people, `p0001` to `p1200` in the order of their uid, which is the order
// ldap-rest pages them in. Its owner is the first, and two of its admins stand before and past the
// 1000th. The statement counts three of them: a member before the 1000th, the admin past it and
// a member past it.
interface BigOrganization {
	readonly id: string;
	readonly domain: string;
	readonly directory: FakeOrganization;
	readonly owner: FakePerson;
	readonly earlyMember: FakePerson;
	readonly lateAdmin: FakePerson;
	readonly lateMember: FakePerson;
}

const ROLES = new Map<number, FakeRole>([
	[1, 'owner'],
	[500, 'admin'],
	[1100, 'admin']
]);
const ADMIN_UIDS = ['p0001', 'p0500', 'p1100'];

function makeUid(rank: number): string {
	return `p${String(rank).padStart(4, '0')}`;
}

function makeBigOrganization(id: string, name: string): BigOrganization {
	const domain = `${id}.example.test`;
	const makePerson = (rank: number): FakePerson => ({
		email: `${makeUid(rank)}@${domain}`,
		name: `Person ${String(rank).padStart(4, '0')}`
	});
	return {
		id,
		domain,
		directory: {
			id,
			name,
			domain,
			users: Array.from({ length: PEOPLE }, (_, index) => {
				const person = makePerson(index + 1);
				return {
					uid: makeUid(index + 1),
					displayName: person.name,
					mail: person.email,
					role: ROLES.get(index + 1) ?? 'member'
				};
			})
		},
		owner: makePerson(1),
		earlyMember: makePerson(2),
		lateAdmin: makePerson(1100),
		lateMember: makePerson(1150)
	};
}

// The Matrix account that the bridge's homeserver names for a person: their address's local part.
function makeMatrixUserId(person: FakePerson, organization: BigOrganization): string {
	return `@${person.email.split('@')[0] ?? ''}:${organization.domain}`;
}

// Read where the directory has a size limit, and where nothing limits it.
const LIMITED = makeBigOrganization('limited', 'Limited Industries');
const UNLIMITED = makeBigOrganization('unlimited', 'Unlimited Industries');

interface StatementReading {
	readonly status: number;
	readonly directory: string;
	readonly names: Readonly<Record<string, string | null>>;
}

describe("the platform's reads of the directory for an organization of more than 1000 people (#371)", () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let directory: FakeLdapRest;
	let platform: RunningPlatform;
	let client: ReturnType<typeof makeConsoleClient>;

	const callTwakePro = (actor: string, path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			actor: encodeURIComponent(actor)
		});
	const callConsole = (person: FakePerson, path: string): Promise<ConsoleAnswer> => {
		const session: ConsoleSession = client.signIn(person);
		return session.call('GET', path);
	};
	const createBridge = async (organization: BigOrganization): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId: organization.id,
			serverName: organization.domain,
			homeserverUrl: 'http://127.0.0.1:9',
			twakeChatUrl: `https://chat.${organization.domain}`
		});
		expect(answer.status).toBe(201);
		const created = answer.body as { id?: string; bridge?: { id: string } };
		const id = created.id ?? created.bridge?.id;
		if (id === undefined) throw new Error('The platform told no id for the bridge');
		return id;
	};
	// How many pages of an organization's people the platform asked the directory for so far.
	const countPeoplePages = (organization: BigOrganization): number =>
		directory.requests.filter(({ path }) =>
			path.startsWith(`/api/v1/organizations/${organization.id}/users`)
		).length;

	// The admin past the 1000th person is let in, in the console and in Twake Pro, and a member past
	// it is not: both ask the directory for the organizations of the person's address, a search that
	// one entry matches, and read none of the organization's people.
	const expectLateAdminLetIn = async (organization: BigOrganization): Promise<void> => {
		const before = directory.requests.length;
		const route = `/organizations/${organization.id}/statements`;

		const admin = await callConsole(organization.lateAdmin, '/me');
		const adminInTwakePro = await callTwakePro(organization.lateAdmin.email, route);
		const member = await callConsole(organization.lateMember, '/me');
		const memberInTwakePro = await callTwakePro(organization.lateMember.email, route);

		expect(admin).toMatchObject({
			status: 200,
			body: {
				roles: ['organization-admin'],
				organizations: [{ id: organization.id, domain: organization.domain }]
			}
		});
		expect(adminInTwakePro.status).toBe(200);
		expect(member.body).toMatchObject({ roles: [], organizations: [] });
		expect(memberInTwakePro).toMatchObject({ status: 403, body: { error: 'forbidden' } });
		const asked = directory.requests.slice(before).map(({ path }) => path);
		expect(asked.length).toBeGreaterThan(0);
		expect(asked.filter((path) => !/^\/api\/v1\/users\/[^/]+\/organizations$/.test(path))).toEqual(
			[]
		);
	};

	// The organization's screen in the console, which shows its owner and its admins, as the admin
	// past the 1000th person sees it.
	const readOverview = (organization: BigOrganization): Promise<ConsoleAnswer> =>
		callConsole(organization.lateAdmin, `/organizations/${organization.id}`);
	const expectEveryAdminListed = async (organization: BigOrganization): Promise<void> => {
		const answer = await readOverview(organization);

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({
			id: organization.id,
			admins: {
				state: 'listed',
				admins: [
					{ uid: ADMIN_UIDS[0], role: 'owner' },
					{ uid: ADMIN_UIDS[1], role: 'admin' },
					{ uid: ADMIN_UIDS[2], role: 'admin' }
				]
			}
		});
	};

	// The statement of the current month, which counts the three people of the organization whose
	// links the platform copied, and names them from the directory.
	const readStatement = async (organization: BigOrganization): Promise<StatementReading> => {
		const answer = await callTwakePro(
			organization.owner.email,
			`/organizations/${organization.id}/statements/${MONTHS.current}`
		);
		const body = answer.body as {
			directory: string;
			people: readonly { matrixUserId: string; displayName: string | null }[];
		};
		return {
			status: answer.status,
			directory: body.directory,
			names: Object.fromEntries(
				body.people.map(({ matrixUserId, displayName }) => [matrixUserId, displayName])
			)
		};
	};
	const findStatementPeople = (organization: BigOrganization): readonly FakePerson[] => [
		organization.earlyMember,
		organization.lateAdmin,
		organization.lateMember
	];
	const expectEveryPersonNamed = async (organization: BigOrganization): Promise<void> => {
		expect(await readStatement(organization)).toEqual({
			status: 200,
			directory: 'available',
			names: Object.fromEntries(
				findStatementPeople(organization).map((person) => [
					makeMatrixUserId(person, organization),
					person.name
				])
			)
		});
	};

	// The allowlist's search, which the admin past the 1000th person makes.
	const searchPeople = (organization: BigOrganization, text: string): Promise<ConsoleAnswer> =>
		callConsole(
			organization.lateAdmin,
			`/organizations/${organization.id}/directory?q=${encodeURIComponent(text)}`
		);
	const expectLateMemberFound = async (organization: BigOrganization): Promise<void> => {
		const answer = await searchPeople(organization, makeUid(1150));

		expect(answer).toMatchObject({
			status: 200,
			body: {
				people: [
					{
						matrixUserId: makeMatrixUserId(organization.lateMember, organization),
						displayName: organization.lateMember.name,
						mail: organization.lateMember.email,
						status: 'active',
						onAllowlist: false
					}
				],
				page: 1,
				hasNextPage: false
			}
		});
	};
	const expectBroadSearchAnswered = async (organization: BigOrganization): Promise<void> => {
		const answer = await searchPeople(organization, BROAD_SEARCH);

		expect(answer.status).toBe(200);
		const { people, page, hasNextPage } = answer.body as {
			people: readonly { matrixUserId: string }[];
			page: number;
			hasNextPage: boolean;
		};
		expect(people.map(({ matrixUserId }) => matrixUserId)).toEqual(
			Array.from({ length: SEARCH_PAGE_SIZE }, (_, index) =>
				makeMatrixUserId(
					{ email: `${makeUid(index + 1)}@${organization.domain}`, name: '' },
					organization
				)
			)
		);
		expect(page).toBe(1);
		expect(hasNextPage).toBe(true);
	};

	beforeAll(async () => {
		sso = await startFakeSso();
		directory = await startFakeLdapRest();
		directory.setDirectory([LIMITED.directory, UNLIMITED.directory]);
		workplace = await startFakeWorkplace(
			new Map(
				[LIMITED, UNLIMITED].map(({ id, domain }) => [id, { chartVersion: CHART_VERSION, domain }])
			)
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [PLATFORM_ADMIN.email], ldapRest: directory },
			settings: {
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN,
				ORGANIZATIONS_HOMESERVER_URL_PATTERN:
					'http://chat-org-{organization}-twake-synapse.saas-a.svc:8008',
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: 'https://chat.{domain}'
			}
		});
		platform.logGuard.addCanary(TWAKE_PRO_TOKEN);
		client = makeConsoleClient(platform, sso);
		for (const organization of [LIMITED, UNLIMITED]) {
			const bridgeId = await createBridge(organization);
			await saveCopiedLinkPeriods(
				platform.databaseUrl,
				findStatementPeople(organization).map((person) => ({
					bridgeId,
					matrixUserId: makeMatrixUserId(person, organization),
					startedAt: MONTHS.startOfCurrent,
					endedAt: null
				}))
			);
		}
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await directory?.close();
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	describe(`where ldap-rest binds as an OpenLDAP account with a size limit of ${String(SIZE_LIMIT)}`, () => {
		beforeAll(() => {
			directory.setEntryLimit(SIZE_LIMIT);
		});

		afterAll(() => {
			directory.setEntryLimit(null);
		});

		describe('the admins whom Twake Pro and the console let in', () => {
			it('lets in an admin whom the directory lists past its 1000th person, in the console and in Twake Pro, and not a member', async () => {
				await expectLateAdminLetIn(LIMITED);
			});

			it('shows the organization to that admin, and says the directory does not answer for its admins, not that it lists none besides its owner', async () => {
				const answer = await readOverview(LIMITED);

				expect(answer).toMatchObject({
					status: 200,
					body: { id: LIMITED.id, admins: { state: 'unavailable' } }
				});
				expect(platform.findLogLines('console organization admins failed').at(-1)).toMatchObject({
					error: { type: 'LdapRestError', code: 'failed', status: 500 }
				});
			});

			// #371: the console cannot list the admins of an organization of more than 1000 people.
			it.fails(
				"lists the organization's admins, the one past the 1000th person included (#371)",
				async () => {
					await expectEveryAdminListed(LIMITED);
				}
			);
		});

		describe('the people whom a statement names', () => {
			it('says the directory does not answer, and names no one, not that it answers and knows no one of the people it lists', async () => {
				const reading = await readStatement(LIMITED);

				expect(reading).toEqual({
					status: 200,
					directory: 'unavailable',
					names: Object.fromEntries(
						findStatementPeople(LIMITED).map((person) => [makeMatrixUserId(person, LIMITED), null])
					)
				});
				expect(platform.findLogLines('twake-pro statement directory failed').at(-1)).toMatchObject({
					error: { type: 'LdapRestError', code: 'failed', status: 500 }
				});
			});

			// #371: the statement of an organization of more than 1000 people names no one.
			it.fails(
				'names every person of the statement, the one past the 1000th person included (#371)',
				async () => {
					await expectEveryPersonNamed(LIMITED);
				}
			);
		});

		describe("the people whom the allowlist's search finds", () => {
			it('finds a person past the 1000th by a search that few people match, since the directory applies the search before its limit', async () => {
				await expectLateMemberFound(LIMITED);
			});

			it('says the directory does not answer to a search that more than 1000 people match, not that no one matches it', async () => {
				const answer = await searchPeople(LIMITED, BROAD_SEARCH);

				expect(answer).toMatchObject({ status: 503, body: { error: 'unavailable' } });
				expect(platform.findLogLines('console directory search failed').at(-1)).toMatchObject({
					error: { type: 'LdapRestError', code: 'failed', status: 500 }
				});
			});

			// #371: a search that more than 1000 people match has no page at all.
			it.fails(
				'answers a search that more than 1000 people match with its first page (#371)',
				async () => {
					await expectBroadSearchAnswered(LIMITED);
				}
			);
		});
	});

	describe("where nothing limits the directory's answers, as on the development platform, whose ldap-rest binds as OpenLDAP's root account", () => {
		beforeAll(() => {
			directory.setEntryLimit(null);
		});

		describe('the admins whom Twake Pro and the console let in', () => {
			it('lets in an admin whom the directory lists past its 1000th person, in the console and in Twake Pro, and not a member', async () => {
				await expectLateAdminLetIn(UNLIMITED);
			});

			it("lists the organization's admins, the one past the 1000th person included, reading its 1200 people in three pages", async () => {
				const before = countPeoplePages(UNLIMITED);

				await expectEveryAdminListed(UNLIMITED);

				expect(countPeoplePages(UNLIMITED) - before).toBe(3);
			});
		});

		describe('the people whom a statement names', () => {
			it('names every person of the statement, the one past the 1000th person included', async () => {
				await expectEveryPersonNamed(UNLIMITED);
			});
		});

		describe("the people whom the allowlist's search finds", () => {
			it('finds a person past the 1000th by a search that few people match', async () => {
				await expectLateMemberFound(UNLIMITED);
			});

			it('answers a search that more than 1000 people match with its first page', async () => {
				await expectBroadSearchAnswered(UNLIMITED);
			});
		});
	});
});
