import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { callApplication, type ApplicationAnswer } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization,
	type FakeUser
} from './harness/fake-ldap-rest.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	formatMonthAfter,
	formatMonthBefore,
	makeTestMonths,
	saveCopiedLinkPeriods
} from './harness/link-periods.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	callApplicationFile,
	readFileText,
	type ApplicationFile
} from './harness/statement-files.js';

// A month's statement of an organization, as Twake Pro and the Twake dashboard read it: each
// person once whatever the bridges and the links they had, with the month before and what changed.
// The platform runs without the console, with a fake of the directory, and reads its own clock:
// the months are this one and the one before. The tests run in their order: the first makes the
// bridges whose statements the others read.
const DASHBOARD_TOKEN = makeToken();
const TWAKE_PRO_TOKEN = makeToken();
const MONTHS = makeTestMonths();

const ADAM = '@adam:acme.example.com';
const DANA = '@dana:acme.example.com';
const LEAVER = '@leaver:acme.example.com';
const MIA = '@mia:acme.example.com';
const GUS = '@gus:globex.example.com';
const SAM = '@sam:abandoned.example.com';

// The address of each organization's owner, whom Twake Pro names.
const OWNERS = {
	acme: 'olga@acme.example.com',
	globex: 'gus@globex.example.com',
	umbrella: 'uma@umbrella.example.com'
} as const;

function makeUser(
	uid: string,
	displayName: string,
	role: FakeUser['role'],
	domain: string,
	options: { readonly disabled?: boolean } = {}
): FakeUser {
	return {
		uid,
		displayName,
		mail: `${uid}@${domain}`,
		role,
		...(options.disabled === true ? { disabled: true } : {})
	};
}

const ACME_PEOPLE: readonly FakeUser[] = [
	makeUser('adam', 'Adam Admin', 'admin', 'acme.example.com'),
	makeUser('dana', 'Dana Disabled', 'member', 'acme.example.com', { disabled: true }),
	makeUser('mia', 'Mia Member', 'member', 'acme.example.com'),
	makeUser('moe', 'Moe Moderator', 'moderator', 'acme.example.com'),
	makeUser('olga', 'Olga Owner', 'owner', 'acme.example.com'),
	makeUser('rob', 'Rob Brown', 'member', 'acme.example.com')
];

const DIRECTORY: readonly FakeOrganization[] = [
	{ id: 'acme', name: 'Acme Industries', domain: 'acme.example.com', users: ACME_PEOPLE },
	{
		id: 'globex',
		name: 'Globex Corporation',
		domain: 'globex.example.com',
		users: [makeUser('gus', 'Gus Owner', 'owner', 'globex.example.com')]
	},
	{
		id: 'umbrella',
		name: 'Umbrella Corporation',
		domain: 'umbrella.example.com',
		users: [makeUser('uma', 'Uma Owner', 'owner', 'umbrella.example.com')]
	},
	// Three names that a spreadsheet would read as something else than a name: a formula, a text
	// that holds the file's separator and quotes, and a telephone number.
	{
		id: 'hooli',
		name: 'Hooli',
		domain: 'hooli.example.com',
		users: [
			makeUser('eve', '=HYPERLINK("http://evil.example";"x")', 'member', 'hooli.example.com'),
			makeUser('fay', 'Fay; "Quoted"', 'member', 'hooli.example.com'),
			makeUser('gil', '+33 6 12 34 56 78', 'member', 'hooli.example.com')
		]
	}
];

// What the platform answers when a month has none, or is none, and to a person who has no right to
// the organization.
const NOT_FOUND = { status: 404, body: { error: 'not found' } };
const INVALID = { status: 400, body: { error: 'invalid' } };
const FORBIDDEN = { status: 403, body: { error: 'forbidden' } };

// A bridge's own statement, as the admin API and the command line give it.
interface AdminBridgeStatement {
	readonly bridgeId: string;
	readonly organizationId: string;
	readonly billedInternalUsers: number;
	readonly matrixUserIds: readonly string[];
}

function summarize(answer: ApplicationAnswer): { status: number; body: unknown } {
	return { status: answer.status, body: answer.body };
}

// What a file holds: the byte order mark, then each row ended by a line break.
function makeFileText(...rows: readonly string[]): string {
	return `\uFEFF${rows.map((row) => `${row}\r\n`).join('')}`;
}

// How each language says "Month", the first cell of every file.
const MONTH_LABELS = {
	de: 'Monat',
	en: 'Month',
	es: 'Mes',
	fr: 'Mois',
	it: 'Mese',
	ru: 'Месяц',
	vi: 'Tháng'
} as const;

describe("an organization's statement of a month", () => {
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let closedWorkplace = false;

	const callDashboard = (path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/dashboard${path}`, { token: DASHBOARD_TOKEN });
	const callTwakePro = (actor: string, path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			actor: encodeURIComponent(actor)
		});
	const callDashboardFile = (path: string): Promise<ApplicationFile> =>
		callApplicationFile(platform, `/dashboard${path}`, { token: DASHBOARD_TOKEN });
	const callTwakeProFile = (actor: string, path: string): Promise<ApplicationFile> =>
		callApplicationFile(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			actor: encodeURIComponent(actor)
		});
	const createBridge = async (organizationId: string): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: `${organizationId}.example.com`,
			homeserverUrl: `http://chat-org-${organizationId}-twake-synapse.saas-a.svc:8008`,
			twakeChatUrl: `https://chat.${organizationId}.example.com`
		});
		expect(answer.status).toBe(201);
		const created = answer.body as { id?: string; bridge?: { id: string } };
		const id = created.id ?? created.bridge?.id;
		if (id === undefined) throw new Error('The platform told no id for the bridge');
		return id;
	};
	const fetchAdminStatements = async (month: string): Promise<readonly AdminBridgeStatement[]> => {
		const answer = await platform.callApi('GET', `/statements/${month}`);
		expect(answer.status).toBe(200);
		return (answer.body as { bridges: readonly AdminBridgeStatement[] }).bridges;
	};
	// The requests the directory got for an organization's people while a call went on.
	const countPeopleRequests = async (
		organizationId: string,
		call: () => Promise<unknown>
	): Promise<{ pages: number; searches: number }> => {
		const before = directory.requests.length;
		await call();
		const requests = directory.requests
			.slice(before)
			.filter(({ path }) => path.startsWith(`/api/v1/organizations/${organizationId}/users`));
		return {
			pages: requests.length,
			searches: requests.filter(({ query }) => 'search' in query).length
		};
	};

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		workplace = await startFakeWorkplace(
			new Map([
				['acme', { chartVersion: CHART_VERSION, domain: 'acme.example.com' }],
				['globex', { chartVersion: CHART_VERSION, domain: 'globex.example.com' }],
				['umbrella', { chartVersion: CHART_VERSION, domain: 'umbrella.example.com' }],
				['hooli', { chartVersion: CHART_VERSION, domain: 'hooli.example.com' }],
				// Its domain comes before the others', where its id comes after.
				['zeta', { chartVersion: CHART_VERSION, domain: 'a-first.example.com' }]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN,
				ORGANIZATIONS_HOMESERVER_URL_PATTERN:
					'http://chat-org-{organization}-twake-synapse.saas-a.svc:8008',
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: 'https://chat.{domain}',
				LDAP_REST_URL: directory.url,
				LDAP_REST_SERVICE_ID: directory.serviceId,
				LDAP_REST_HMAC_SECRET: directory.secret,
				// The person who asks is known for as long as it may be, so that the tests that make the
				// directory fail go on after a first read of who they are.
				LDAP_REST_CACHE_SECONDS: '300'
			}
		});
		for (const secret of [
			DASHBOARD_TOKEN,
			TWAKE_PRO_TOKEN,
			directory.secret,
			...directory.secrets
		]) {
			platform.logGuard.addCanary(secret);
		}
	}, 600_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		if (!closedWorkplace) await workplace?.close();
		await directory?.close();
		expect(failures).toEqual([]);
	});

	it("counts once a person who has links in two bridges of the organization, a deleted one and the one made again, and whose link ended and was made again, where the admin API's statements count each bridge", async () => {
		const first = await createBridge('acme');
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{
				bridgeId: first,
				matrixUserId: ADAM,
				startedAt: MONTHS.inPrevious(3),
				endedAt: MONTHS.inPrevious(10)
			},
			{ bridgeId: first, matrixUserId: ADAM, startedAt: MONTHS.inPrevious(12), endedAt: null },
			{
				bridgeId: first,
				matrixUserId: DANA,
				startedAt: MONTHS.inPrevious(3),
				endedAt: MONTHS.inPrevious(20)
			},
			{ bridgeId: first, matrixUserId: LEAVER, startedAt: MONTHS.inPrevious(4), endedAt: null }
		]);
		expect((await platform.callApi('DELETE', `/bridges/${first}`)).status).toBe(200);
		const second = await createBridge('acme');
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{ bridgeId: second, matrixUserId: ADAM, startedAt: MONTHS.startOfCurrent, endedAt: null },
			{ bridgeId: second, matrixUserId: MIA, startedAt: MONTHS.startOfCurrent, endedAt: null }
		]);

		const statement = await callTwakePro(
			OWNERS.acme,
			`/organizations/acme/statements/${MONTHS.current}`
		);

		const expected = {
			month: MONTHS.current,
			isOver: false,
			organization: { id: 'acme', domain: 'acme.example.com' },
			directory: 'available',
			billedInternalUsers: 3,
			previous: { month: MONTHS.previous, billedInternalUsers: 3 },
			people: [
				{ matrixUserId: ADAM, displayName: 'Adam Admin', hasJoined: false },
				{ matrixUserId: LEAVER, displayName: null, hasJoined: false },
				{ matrixUserId: MIA, displayName: 'Mia Member', hasJoined: true }
			],
			left: [{ matrixUserId: DANA, displayName: 'Dana Disabled' }]
		};
		expect(summarize(statement)).toEqual({ status: 200, body: expected });
		expect(statement.headers.get('cache-control')).toBe('no-store');
		expect(
			summarize(await callDashboard(`/organizations/acme/statements/${MONTHS.current}`))
		).toEqual({ status: 200, body: expected });
		// Each bridge's own statement still counts the bridge's people alone, in the admin API and on
		// the command line: the person of two bridges is the organization's count once.
		const bridges = (await fetchAdminStatements(MONTHS.current)).filter(
			({ organizationId }) => organizationId === 'acme'
		);
		expect(bridges).toEqual([
			{
				bridgeId: first,
				organizationId: 'acme',
				billedInternalUsers: 2,
				matrixUserIds: [ADAM, LEAVER]
			},
			{
				bridgeId: second,
				organizationId: 'acme',
				billedInternalUsers: 2,
				matrixUserIds: [ADAM, MIA]
			}
		]);
		const printed = JSON.parse(await platform.runCli(['statements', 'show', MONTHS.current])) as {
			bridges: readonly AdminBridgeStatement[];
		};
		expect(printed.bridges.filter(({ organizationId }) => organizationId === 'acme')).toEqual(
			bridges
		);
		expect(new Set(bridges.flatMap(({ matrixUserIds }) => matrixUserIds))).toEqual(
			new Set(expected.people.map(({ matrixUserId }) => matrixUserId))
		);
	}, 300_000);

	it('has no month before for the first month of an organization, whose people all joined, and no statement before it', async () => {
		const globex = await createBridge('globex');
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{ bridgeId: globex, matrixUserId: GUS, startedAt: MONTHS.startOfCurrent, endedAt: null }
		]);

		const first = await callTwakePro(
			OWNERS.globex,
			`/organizations/globex/statements/${MONTHS.current}`
		);
		const before = await callTwakePro(
			OWNERS.globex,
			`/organizations/globex/statements/${MONTHS.previous}`
		);

		expect(summarize(first)).toEqual({
			status: 200,
			body: {
				month: MONTHS.current,
				isOver: false,
				organization: { id: 'globex', domain: 'globex.example.com' },
				directory: 'available',
				billedInternalUsers: 1,
				previous: null,
				people: [{ matrixUserId: GUS, displayName: 'Gus Owner', hasJoined: true }],
				left: []
			}
		});
		expect(summarize(before)).toEqual(NOT_FOUND);
	}, 300_000);

	it('says a month is over once the next has begun', async () => {
		const answer = await callTwakePro(
			OWNERS.acme,
			`/organizations/acme/statements/${MONTHS.previous}`
		);

		expect(summarize(answer)).toEqual({
			status: 200,
			body: {
				month: MONTHS.previous,
				isOver: true,
				organization: { id: 'acme', domain: 'acme.example.com' },
				directory: 'available',
				billedInternalUsers: 3,
				previous: null,
				people: [
					{ matrixUserId: ADAM, displayName: 'Adam Admin', hasJoined: true },
					{ matrixUserId: DANA, displayName: 'Dana Disabled', hasJoined: true },
					{ matrixUserId: LEAVER, displayName: null, hasJoined: true }
				],
				left: []
			}
		});
	});

	it('tells the months that have a statement, from the first that an organization has a bridge or a link in to the current one', async () => {
		expect(summarize(await callTwakePro(OWNERS.acme, '/organizations/acme/statements'))).toEqual({
			status: 200,
			body: { firstMonth: MONTHS.previous, currentMonth: MONTHS.current }
		});
		expect(
			summarize(await callTwakePro(OWNERS.globex, '/organizations/globex/statements'))
		).toEqual({
			status: 200,
			body: { firstMonth: MONTHS.current, currentMonth: MONTHS.current }
		});
		expect(
			summarize(await callTwakePro(OWNERS.umbrella, '/organizations/umbrella/statements'))
		).toEqual({ status: 200, body: { firstMonth: null, currentMonth: MONTHS.current } });
		expect(summarize(await callDashboard('/statements'))).toEqual({
			status: 200,
			body: { firstMonth: MONTHS.previous, currentMonth: MONTHS.current }
		});
	});

	it('refuses what is no month, a month before the first or after the current, and any month of an organization that never had a bridge', async () => {
		const statements = '/organizations/acme/statements';
		for (const month of [formatMonthBefore(MONTHS.previous), formatMonthAfter(MONTHS.current)]) {
			expect(summarize(await callTwakePro(OWNERS.acme, `${statements}/${month}`))).toEqual(
				NOT_FOUND
			);
			expect(summarize(await callDashboard(`${statements}/${month}`))).toEqual(NOT_FOUND);
			expect(summarize(await callDashboard(`/statements/${month}`))).toEqual(NOT_FOUND);
		}
		for (const month of [
			'2026-13',
			'2026-00',
			'2026-1',
			'26-12',
			'december',
			'2026-12-01',
			'0999-12'
		]) {
			expect(summarize(await callTwakePro(OWNERS.acme, `${statements}/${month}`))).toEqual(INVALID);
			expect(summarize(await callDashboard(`${statements}/${month}`))).toEqual(INVALID);
			expect(summarize(await callDashboard(`/statements/${month}`))).toEqual(INVALID);
		}
		const umbrella = `/organizations/umbrella/statements/${MONTHS.current}`;
		expect(summarize(await callTwakePro(OWNERS.umbrella, umbrella))).toEqual(NOT_FOUND);
		expect(summarize(await callDashboard(umbrella))).toEqual(NOT_FOUND);
	});

	it("reads only the organization the person administers, as every route of its scope does, and only with the application's token", async () => {
		const route = `/organizations/acme/statements/${MONTHS.current}`;
		for (const path of [route, '/organizations/acme/statements']) {
			expect(summarize(await callTwakePro(OWNERS.globex, path))).toEqual(FORBIDDEN);
		}
		expect(
			summarize(
				await callTwakePro(OWNERS.acme, `/organizations/nowhere/statements/${MONTHS.current}`)
			)
		).toEqual(FORBIDDEN);
		expect(
			summarize(await callApplication(platform, `/twake-pro${route}`, { token: TWAKE_PRO_TOKEN }))
		).toEqual({ status: 400, body: { error: 'actor required' } });
		for (const [path, token] of [
			[`/twake-pro${route}`, DASHBOARD_TOKEN],
			['/dashboard/statements', TWAKE_PRO_TOKEN]
		] as const) {
			expect(
				summarize(
					await callApplication(platform, path, { token, actor: encodeURIComponent(OWNERS.acme) })
				)
			).toEqual({ status: 401, body: { error: 'unauthorized' } });
		}
		// The platform's months are the Twake dashboard's: Twake Pro has no route for them.
		expect(summarize(await callTwakePro(OWNERS.acme, '/statements'))).toEqual(NOT_FOUND);
		expect(summarize(await callTwakePro(OWNERS.acme, `/statements/${MONTHS.current}`))).toEqual(
			NOT_FOUND
		);
	});

	it('reads the organization’s people a page at a time, never one at a time, whatever the number of people a statement holds', async () => {
		const route = `/organizations/acme/statements/${MONTHS.current}`;

		const whole = await countPeopleRequests('acme', () => callTwakePro(OWNERS.acme, route));
		directory.setMaxPageLimit(2);
		let paged: Awaited<ReturnType<typeof countPeopleRequests>>;
		let answer: ApplicationAnswer | null = null;
		try {
			paged = await countPeopleRequests('acme', async () => {
				answer = await callTwakePro(OWNERS.acme, route);
			});
		} finally {
			directory.setMaxPageLimit(500);
		}

		// Four accounts are named, from the six people of the directory: one request, then three of
		// two people.
		expect(whole).toEqual({ pages: 1, searches: 0 });
		expect(paged).toEqual({ pages: 3, searches: 0 });
		expect((answer as ApplicationAnswer | null)?.body).toMatchObject({
			directory: 'available',
			people: [{ displayName: 'Adam Admin' }, { displayName: null }, { displayName: 'Mia Member' }],
			left: [{ displayName: 'Dana Disabled' }]
		});
	});

	it('gives the accounts alone, with their counts, while the directory does not answer', async () => {
		const route = `/organizations/acme/statements/${MONTHS.current}`;
		directory.setAvailable(false);
		let twakePro: ApplicationAnswer;
		let dashboard: ApplicationAnswer;
		try {
			twakePro = await callTwakePro(OWNERS.acme, route);
			dashboard = await callDashboard(route);
		} finally {
			directory.setAvailable(true);
		}

		const expected = {
			month: MONTHS.current,
			isOver: false,
			organization: { id: 'acme', domain: 'acme.example.com' },
			directory: 'unavailable',
			billedInternalUsers: 3,
			previous: { month: MONTHS.previous, billedInternalUsers: 3 },
			people: [
				{ matrixUserId: ADAM, displayName: null, hasJoined: false },
				{ matrixUserId: LEAVER, displayName: null, hasJoined: false },
				{ matrixUserId: MIA, displayName: null, hasJoined: true }
			],
			left: [{ matrixUserId: DANA, displayName: null }]
		};
		expect(summarize(twakePro)).toEqual({ status: 200, body: expected });
		expect(summarize(dashboard)).toEqual({ status: 200, body: expected });
		expect(platform.findLogLines('twake-pro statement directory failed').length).toBeGreaterThan(0);
	});

	it('reads the month of every organization, one line each: those billed in it or in the month before, and those with a bridge, by domain then by id, the ones the control plane no longer deploys last', async () => {
		const zeta = await createBridge('zeta');
		expect(zeta).toMatch(/^[0-9a-f]{12}$/);
		const abandoned = await createBridge('abandoned');
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{ bridgeId: abandoned, matrixUserId: SAM, startedAt: MONTHS.startOfCurrent, endedAt: null }
		]);

		const month = await callDashboard(`/statements/${MONTHS.current}`);
		const first = await callDashboard(`/statements/${MONTHS.previous}`);

		expect(summarize(month)).toEqual({
			status: 200,
			body: {
				month: MONTHS.current,
				isOver: false,
				previousMonth: MONTHS.previous,
				controlPlane: 'available',
				organizations: [
					{
						id: 'zeta',
						domain: 'a-first.example.com',
						billedInternalUsers: 0,
						previousBilledInternalUsers: 0,
						joined: 0,
						left: 0
					},
					{
						id: 'acme',
						domain: 'acme.example.com',
						billedInternalUsers: 3,
						previousBilledInternalUsers: 3,
						joined: 1,
						left: 1
					},
					{
						id: 'globex',
						domain: 'globex.example.com',
						billedInternalUsers: 1,
						previousBilledInternalUsers: 0,
						joined: 1,
						left: 0
					},
					{
						id: 'abandoned',
						domain: null,
						billedInternalUsers: 1,
						previousBilledInternalUsers: 0,
						joined: 1,
						left: 0
					}
				]
			}
		});
		// The first month of the platform has no month before it: the people of the month all joined.
		expect(summarize(first)).toEqual({
			status: 200,
			body: {
				month: MONTHS.previous,
				isOver: true,
				previousMonth: null,
				controlPlane: 'available',
				organizations: [
					{
						id: 'acme',
						domain: 'acme.example.com',
						billedInternalUsers: 3,
						previousBilledInternalUsers: 0,
						joined: 3,
						left: 0
					}
				]
			}
		});
		// The organizations whose bridge was made after that month have no line in it, as they have
		// no statement of it: each line opens.
		for (const organization of ['zeta', 'globex', 'abandoned']) {
			expect(
				summarize(
					await callDashboard(`/organizations/${organization}/statements/${MONTHS.previous}`)
				)
			).toEqual(NOT_FOUND);
		}
	}, 300_000);

	it('names nobody, and says the directory does not know the organization, for a person of an organization the directory lists none of, and tells no domain for one the control plane no longer deploys', async () => {
		const answer = await callDashboard(`/organizations/abandoned/statements/${MONTHS.current}`);

		expect(summarize(answer)).toEqual({
			status: 200,
			body: {
				month: MONTHS.current,
				isOver: false,
				organization: { id: 'abandoned', domain: null },
				directory: 'unknown',
				billedInternalUsers: 1,
				previous: null,
				people: [{ matrixUserId: SAM, displayName: null, hasJoined: true }],
				left: []
			}
		});
	});

	it('gives the statement as a file that a spreadsheet opens with its accents, named after the domain and the month, the same in Twake Pro and in the Twake dashboard', async () => {
		const route = `/organizations/acme/statements/${MONTHS.current}/csv`;

		const twakePro = await callTwakeProFile(OWNERS.acme, route);
		const dashboard = await callDashboardFile(route);

		expect(twakePro.status).toBe(200);
		expect(twakePro.headers.get('content-type')).toBe('text/csv; charset=utf-8');
		expect(twakePro.headers.get('content-disposition')).toBe(
			`attachment; filename="statement-acme.example.com-${MONTHS.current}.csv"`
		);
		expect(twakePro.headers.get('cache-control')).toBe('no-store');
		expect([...twakePro.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
		expect(readFileText(twakePro)).toBe(
			makeFileText(
				`Mois;${MONTHS.current}`,
				'Identifiant de l’organisation;acme',
				'Domaine;acme.example.com',
				'Collaborateurs facturés;3',
				`Mois précédent;${MONTHS.previous}`,
				'Collaborateurs facturés le mois précédent;3',
				'Arrivés depuis le mois précédent;1',
				'Partis depuis le mois précédent;1',
				'Ce mois n’est pas terminé : les chiffres peuvent encore changer.',
				'',
				'Compte Matrix;Nom;Arrivé depuis le mois précédent',
				"'@adam:acme.example.com;Adam Admin;non",
				"'@leaver:acme.example.com;;non",
				"'@mia:acme.example.com;Mia Member;oui",
				'',
				'Partis depuis le mois précédent',
				'Compte Matrix;Nom',
				"'@dana:acme.example.com;Dana Disabled"
			)
		);
		expect(dashboard.status).toBe(200);
		expect(dashboard.headers.get('content-disposition')).toBe(
			twakePro.headers.get('content-disposition')
		);
		expect(dashboard.bytes.equals(twakePro.bytes)).toBe(true);
	});

	it('gives a month that is over without the line that says it is not, and the first month without a month before', async () => {
		const file = await callTwakeProFile(
			OWNERS.acme,
			`/organizations/acme/statements/${MONTHS.previous}/csv?language=en`
		);

		expect(file.status).toBe(200);
		expect(file.headers.get('content-disposition')).toBe(
			`attachment; filename="statement-acme.example.com-${MONTHS.previous}.csv"`
		);
		expect(readFileText(file)).toBe(
			makeFileText(
				`Month;${MONTHS.previous}`,
				'Organization ID;acme',
				'Domain;acme.example.com',
				'Billed internal users;3',
				'Month before;none (first month)',
				'',
				'Matrix account;Name;Joined since the month before',
				"'@adam:acme.example.com;Adam Admin;yes",
				"'@dana:acme.example.com;Dana Disabled;yes",
				"'@leaver:acme.example.com;;yes"
			)
		);
	});

	it('writes the file in the language asked among the seven, and refuses any other', async () => {
		const route = `/organizations/acme/statements/${MONTHS.current}/csv`;

		for (const [language, month] of Object.entries(MONTH_LABELS)) {
			const file = await callTwakeProFile(OWNERS.acme, `${route}?language=${language}`);

			expect(file.status).toBe(200);
			expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8');
			expect(readFileText(file).split('\r\n')[0]).toBe(`\uFEFF${month};${MONTHS.current}`);
		}
		for (const query of [
			'?language=pt',
			'?language=',
			'?language=FR',
			'?lang=fr',
			'?language=fr&x=1'
		]) {
			expect(summarize(await callTwakePro(OWNERS.acme, `${route}${query}`))).toEqual(INVALID);
		}
	});

	it("gives every organization's month as a file, one line each, with an empty domain for one the control plane does not deploy", async () => {
		const file = await callDashboardFile(`/statements/${MONTHS.current}/csv?language=en`);

		expect(file.status).toBe(200);
		expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8');
		expect(file.headers.get('content-disposition')).toBe(
			`attachment; filename="statements-${MONTHS.current}.csv"`
		);
		expect(readFileText(file)).toBe(
			makeFileText(
				`Month;${MONTHS.current}`,
				`Month before;${MONTHS.previous}`,
				'This month is not over: the figures may still change.',
				'',
				'Organization ID;Domain;Billed internal users;Billed internal users the month before;Joined since the month before;Left since the month before',
				'zeta;a-first.example.com;0;0;0;0',
				'acme;acme.example.com;3;3;1;1',
				'globex;globex.example.com;1;0;1;0',
				'abandoned;;1;0;1;0'
			)
		);
		const first = await callDashboardFile(`/statements/${MONTHS.previous}/csv?language=en`);
		expect(readFileText(first).split('\r\n').slice(0, 3)).toEqual([
			`\uFEFFMonth;${MONTHS.previous}`,
			'Month before;none (first month)',
			''
		]);
	});

	it('refuses a file as it refuses the statement, in JSON, and to whom the statement is refused', async () => {
		const route = `/organizations/acme/statements`;
		const refused = [
			[`${route}/2026-13/csv`, INVALID],
			[`${route}/december/csv`, INVALID],
			[`${route}/${formatMonthBefore(MONTHS.previous)}/csv`, NOT_FOUND],
			[`${route}/${formatMonthAfter(MONTHS.current)}/csv`, NOT_FOUND]
		] as const;
		for (const [path, expected] of refused) {
			expect(summarize(await callTwakePro(OWNERS.acme, path))).toEqual(expected);
			expect(summarize(await callDashboard(path))).toEqual(expected);
		}
		const withoutBridge = `/organizations/umbrella/statements/${MONTHS.current}/csv`;
		expect(summarize(await callTwakePro(OWNERS.umbrella, withoutBridge))).toEqual(NOT_FOUND);
		expect(summarize(await callDashboard(withoutBridge))).toEqual(NOT_FOUND);
		expect(summarize(await callDashboard('/statements/2026-13/csv'))).toEqual(INVALID);
		expect(
			summarize(await callDashboard(`/statements/${formatMonthAfter(MONTHS.current)}/csv`))
		).toEqual(NOT_FOUND);
		expect(summarize(await callTwakePro(OWNERS.globex, `${route}/${MONTHS.current}/csv`))).toEqual(
			FORBIDDEN
		);
		expect(
			summarize(
				await callApplication(platform, `/twake-pro${route}/${MONTHS.current}/csv`, {
					token: TWAKE_PRO_TOKEN
				})
			)
		).toEqual({ status: 400, body: { error: 'actor required' } });
		expect(
			summarize(
				await callApplication(platform, `/dashboard/statements/${MONTHS.current}/csv`, {
					token: TWAKE_PRO_TOKEN
				})
			)
		).toEqual({ status: 401, body: { error: 'unauthorized' } });
		expect(summarize(await callTwakePro(OWNERS.acme, `/statements/${MONTHS.current}/csv`))).toEqual(
			NOT_FOUND
		);
	});

	it('says in the file that the names could not be read while the directory does not answer, and leaves them empty', async () => {
		directory.setAvailable(false);
		let file: ApplicationFile;
		try {
			file = await callTwakeProFile(
				OWNERS.acme,
				`/organizations/acme/statements/${MONTHS.current}/csv?language=en`
			);
		} finally {
			directory.setAvailable(true);
		}

		const rows = readFileText(file).split('\r\n');
		expect(file.status).toBe(200);
		expect(rows).toContain(
			'The names could not be read from the directory: their column is left empty.'
		);
		expect(rows).toContain("'@adam:acme.example.com;;no");
		expect(rows).toContain("'@dana:acme.example.com;");
	});

	it('writes a name that a spreadsheet would read as a formula as text, and quotes one that holds the separator', async () => {
		const hooli = await createBridge('hooli');
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{
				bridgeId: hooli,
				matrixUserId: '@eve:hooli.example.com',
				startedAt: MONTHS.startOfCurrent,
				endedAt: null
			},
			{
				bridgeId: hooli,
				matrixUserId: '@fay:hooli.example.com',
				startedAt: MONTHS.startOfCurrent,
				endedAt: null
			},
			{
				bridgeId: hooli,
				matrixUserId: '@gil:hooli.example.com',
				startedAt: MONTHS.startOfCurrent,
				endedAt: null
			}
		]);

		const file = await callDashboardFile(`/organizations/hooli/statements/${MONTHS.current}/csv`);

		expect(readFileText(file)).toBe(
			makeFileText(
				`Mois;${MONTHS.current}`,
				'Identifiant de l’organisation;hooli',
				'Domaine;hooli.example.com',
				'Collaborateurs facturés;3',
				'Mois précédent;aucun (premier mois)',
				'Ce mois n’est pas terminé : les chiffres peuvent encore changer.',
				'',
				'Compte Matrix;Nom;Arrivé depuis le mois précédent',
				'\'@eve:hooli.example.com;"\'=HYPERLINK(""http://evil.example"";""x"")";oui',
				'\'@fay:hooli.example.com;"Fay; ""Quoted""";oui',
				"'@gil:hooli.example.com;'+33 6 12 34 56 78;oui"
			)
		);
	});

	it('holds no price in any answer or file, whatever the language', async () => {
		const answers: unknown[] = [
			(await callTwakePro(OWNERS.acme, `/organizations/acme/statements/${MONTHS.current}`)).body,
			(await callTwakePro(OWNERS.acme, '/organizations/acme/statements')).body,
			(await callDashboard(`/statements/${MONTHS.current}`)).body,
			(await callDashboard('/statements')).body
		];
		for (const language of Object.keys(MONTH_LABELS)) {
			for (const path of [
				`/organizations/acme/statements/${MONTHS.current}/csv?language=${language}`,
				`/statements/${MONTHS.current}/csv?language=${language}`
			]) {
				const file = await callDashboardFile(path);
				expect(file.status).toBe(200);
				answers.push(readFileText(file));
			}
		}

		for (const answer of answers) {
			expect(JSON.stringify(answer)).not.toMatch(
				/[€$£¥]|pric|prix|cost|coût|amount|currency|devise/i
			);
		}
	});

	// The control plane goes away last: the domains it gives are not told then, and the numbers,
	// which the platform holds itself, are.
	describe('when the control plane does not answer', () => {
		beforeAll(async () => {
			await workplace.close();
			closedWorkplace = true;
		});

		it('gives no domain to any organization, says so, and keeps the lines in the order of their ids', async () => {
			const answer = await callDashboard(`/statements/${MONTHS.current}`);

			expect(summarize(answer)).toEqual({
				status: 200,
				body: {
					month: MONTHS.current,
					isOver: false,
					previousMonth: MONTHS.previous,
					controlPlane: 'unavailable',
					organizations: [
						{
							id: 'abandoned',
							domain: null,
							billedInternalUsers: 1,
							previousBilledInternalUsers: 0,
							joined: 1,
							left: 0
						},
						{
							id: 'acme',
							domain: null,
							billedInternalUsers: 3,
							previousBilledInternalUsers: 3,
							joined: 1,
							left: 1
						},
						{
							id: 'globex',
							domain: null,
							billedInternalUsers: 1,
							previousBilledInternalUsers: 0,
							joined: 1,
							left: 0
						},
						{
							id: 'hooli',
							domain: null,
							billedInternalUsers: 3,
							previousBilledInternalUsers: 0,
							joined: 3,
							left: 0
						},
						{
							id: 'zeta',
							domain: null,
							billedInternalUsers: 0,
							previousBilledInternalUsers: 0,
							joined: 0,
							left: 0
						}
					]
				}
			});
		});

		it("still gives an organization's statement, with the domain the directory has for it in Twake Pro and none in the Twake dashboard", async () => {
			const route = `/organizations/acme/statements/${MONTHS.current}`;

			const twakePro = await callTwakePro(OWNERS.acme, route);
			const dashboard = await callDashboard(route);

			expect(summarize(twakePro)).toMatchObject({
				status: 200,
				body: { organization: { id: 'acme', domain: 'acme.example.com' }, billedInternalUsers: 3 }
			});
			expect(summarize(dashboard)).toMatchObject({
				status: 200,
				body: { organization: { id: 'acme', domain: null }, billedInternalUsers: 3 }
			});
		});
	});
});
