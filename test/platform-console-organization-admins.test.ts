import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization
} from './harness/fake-ldap-rest.js';
import {
	startFakeSso,
	type FakePerson,
	type FakeSso,
	type SignInOptions
} from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

// How long the platform keeps what the directory told it, in seconds: short enough for a test to
// wait it out.
const CACHE_SECONDS = 5;
const WAITING = 'waiting for its home tenant';

// The platform admin, and the people of two organizations as the SSO writes their addresses: Olga's
// has capitals, which the directory, whose fake takes an address as it is given, holds in
// lowercase.
const PLATFORM_ADMIN: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const OLGA: FakePerson = { email: 'Olga.Owner@Acme.Example.Test', name: 'Olga Owner' };
const ADAM: FakePerson = { email: 'adam.admin@acme.example.test', name: 'Adam Admin' };
const MIA: FakePerson = { email: 'mia.member@acme.example.test', name: 'Mia Member' };
const MOE: FakePerson = { email: 'moe.moderator@acme.example.test', name: 'Moe Moderator' };
const GINA: FakePerson = { email: 'gina.globex@globex.example.test', name: 'Gina Globex' };
// Someone the directory does not list at all.
const NOBODY: FakePerson = { email: 'nobody@elsewhere.example.test', name: 'Nobody' };
// The people of an organization whose roles these tests change.
const ZOE: FakePerson = { email: 'zoe.initech@initech.example.test', name: 'Zoe Initech' };
const PAUL: FakePerson = { email: 'paul.initrode@initrode.example.test', name: 'Paul Initrode' };
// An admin of two organizations, and the one of an organization whose users ldap-rest gives badly.
const SAM: FakePerson = { email: 'sam.both@both.example.test', name: 'Sam Both' };
// Someone the directory has not been asked about, for the tests that need its answer not kept.
const RAY: FakePerson = { email: 'ray.newcomer@elsewhere.example.test', name: 'Ray Newcomer' };
const MARY: FakePerson = { email: 'mary.shaky@shaky.example.test', name: 'Mary Shaky' };

function makeDirectory(): readonly FakeOrganization[] {
	return [
		{
			id: 'acme',
			name: 'Acme Industries',
			domain: 'acme.example.test',
			users: [
				{
					uid: 'olga',
					displayName: 'Olga Owner',
					mail: 'olga.owner@acme.example.test',
					role: 'owner'
				},
				{
					uid: 'adam',
					displayName: 'Adam Admin',
					mail: ADAM.email,
					role: 'admin',
					roleAsList: true
				},
				{
					uid: 'dan',
					displayName: 'Dan Disabled',
					mail: 'dan.disabled@acme.example.test',
					role: 'admin',
					disabled: true
				},
				{ uid: 'mia', displayName: 'Mia Member', mail: MIA.email, role: 'member' },
				{ uid: 'moe', displayName: 'Moe Moderator', mail: MOE.email, role: 'moderator' },
				{ uid: 'tim', mail: 'tim.technical@acme.example.test', role: 'admin', technical: true },
				{ uid: 'nameless', mail: 'nameless@acme.example.test', role: 'admin' },
				// An entry of the legacy kind has a cn and no uid, which the directory documents.
				{ uid: 'legacy', mail: 'legacy.entry@acme.example.test', role: 'admin', legacy: true }
			]
		},
		{
			id: 'globex',
			name: 'Globex',
			domain: 'globex.example.test',
			users: [
				{
					uid: 'gina',
					displayName: 'Gina Globex',
					mail: 'gina.globex@globex.example.test',
					role: 'owner'
				}
			]
		},
		{
			id: 'initech',
			name: 'Initech',
			domain: 'initech.example.test',
			users: [
				{ uid: 'zoe', displayName: 'Zoe Initech', mail: ZOE.email, role: 'admin' },
				{
					uid: 'owen',
					displayName: 'Owen Initech',
					mail: 'owen@initech.example.test',
					role: 'owner'
				}
			]
		},
		{
			id: 'initrode',
			name: 'Initrode',
			domain: 'initrode.example.test',
			users: [{ uid: 'paul', displayName: 'Paul Initrode', mail: PAUL.email, role: 'admin' }]
		},
		// ldap-rest lists the organizations where a person is an admin before those where they own.
		{
			id: 'both-two',
			name: 'Both Two',
			domain: 'both.example.test',
			users: [{ uid: 'sam', displayName: 'Sam Both', mail: SAM.email, role: 'admin' }]
		},
		{
			id: 'both-one',
			name: 'Both One',
			domain: 'both.example.test',
			users: [{ uid: 'sam', displayName: 'Sam Both', mail: SAM.email, role: 'owner' }]
		},
		{
			id: 'shaky',
			name: 'Shaky',
			domain: 'shaky.example.test',
			users: [{ uid: 'mary', displayName: 'Mary Shaky', mail: MARY.email, role: 'owner' }]
		},
		// An organization with no bridge that no other test reads, so that the platform has no answer
		// of it kept.
		{
			id: 'quiet',
			name: 'Quiet',
			domain: 'quiet.example.test',
			users: [
				{
					uid: 'quinn',
					displayName: 'Quinn Quiet',
					mail: 'quinn@quiet.example.test',
					role: 'owner'
				}
			]
		},
		// Five people, three of them admins, so that a page of two holds them in three pages.
		{
			id: 'big',
			name: 'Big',
			domain: 'big.example.test',
			users: ['bea:owner', 'bob:member', 'cat:admin', 'dee:member', 'eve:admin'].map((text) => {
				const [uid = '', role = 'member'] = text.split(':');
				return {
					uid,
					displayName: `${uid} Big`,
					mail: `${uid}@big.example.test`,
					role: role as 'owner' | 'admin' | 'member'
				};
			})
		}
	];
}

interface Answer {
	readonly status: number;
	readonly body: unknown;
}

async function callConsole(
	platform: RunningPlatform,
	accessToken: string,
	path: string,
	method = 'GET'
): Promise<Answer> {
	const answer = await fetch(`${platform.publicUrl}/console/api${path}`, {
		method,
		headers: { authorization: `Bearer ${accessToken}` }
	});
	const text = await answer.text();
	return { status: answer.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
}

// A bridge that waits for its home tenant: the platform creates it without one.
async function createBridge(platform: RunningPlatform, organizationId: string): Promise<void> {
	const created = await platform.callApi('POST', '/bridges', {
		organizationId,
		serverName: `${organizationId}.example.test`,
		homeserverUrl: 'http://127.0.0.1:9',
		twakeChatUrl: `https://chat.${organizationId}.example.test`
	});
	expect(created.status).toBe(201);
}

// The people the directory lists, as the organization's screen shows them.
interface ListedAdmin {
	readonly uid: string;
	readonly displayName: string;
	readonly mail: string | null;
	readonly role: string;
	readonly status: string;
}

describe("the console API's organization admins, read from Twake Workplace's directory", () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let directory: FakeLdapRest;
	let platform: RunningPlatform;

	const signIn = (person: FakePerson, options?: SignInOptions): string => {
		const { accessToken } = sso.signIn(person, options);
		platform.logGuard.addCanary(accessToken);
		return accessToken;
	};
	const call = (accessToken: string, path: string, method = 'GET'): Promise<Answer> =>
		callConsole(platform, accessToken, path, method);
	// What the platform asks the directory, by route.
	const countRequests = (
		route: 'organizations of an address' | 'users of an organization'
	): number =>
		directory.requests.filter(({ path }) =>
			route === 'organizations of an address'
				? path.endsWith('/organizations')
				: path.endsWith('/users')
		).length;

	beforeAll(async () => {
		sso = await startFakeSso();
		workplace = await startFakeWorkplace(new Map());
		directory = await startFakeLdapRest();
		directory.setDirectory(makeDirectory());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [PLATFORM_ADMIN.email], ldapRest: directory },
			settings: { LDAP_REST_CACHE_SECONDS: String(CACHE_SECONDS) }
		});
		// Acme has a bridge, which waits for its home tenant; Globex has none.
		await createBridge(platform, 'acme');
	}, 180_000);

	afterEach(() => {
		directory.setAvailable(true);
		// Whatever the directory handed out of its entries, the platform logs none.
		for (const secret of directory.secrets) platform.logGuard.addCanary(secret);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await directory?.close();
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	describe('who is an organization admin', () => {
		it('tells the owner and the admins of an organization so, with the organization, whatever the case of their address', async () => {
			const owner = await call(signIn(OLGA), '/me');
			const admin = await call(signIn(ADAM), '/me');
			const ofGlobex = await call(signIn(GINA), '/me');

			expect(owner).toEqual({
				status: 200,
				body: {
					subject: OLGA.email,
					email: OLGA.email,
					name: OLGA.name,
					roles: ['organization-admin'],
					organizations: [{ id: 'acme', name: 'Acme Industries', domain: 'acme.example.test' }]
				}
			});
			expect(admin.body).toMatchObject({
				roles: ['organization-admin'],
				organizations: [{ id: 'acme' }]
			});
			expect(ofGlobex.body).toMatchObject({
				roles: ['organization-admin'],
				organizations: [{ id: 'globex', name: 'Globex' }]
			});
		});

		it('tells a person ldap-rest does not list as an owner or an admin that they have no role', async () => {
			const answers = await Promise.all(
				[MIA, MOE, NOBODY].map((person) => call(signIn(person), '/me'))
			);

			expect(answers.map(({ body }) => body)).toEqual(
				[MIA, MOE, NOBODY].map((person) => ({
					subject: person.email,
					email: person.email,
					name: person.name,
					roles: [],
					organizations: []
				}))
			);
		});

		it('tells an admin of several organizations all of them', async () => {
			const answer = await call(signIn(SAM), '/me');

			expect(answer.body).toMatchObject({
				roles: ['organization-admin'],
				organizations: [{ id: 'both-one' }, { id: 'both-two' }]
			});
		});

		it('tells a platform admin their role without asking ldap-rest, so that it does not depend on it', async () => {
			const before = directory.requests.length;
			directory.setAvailable(false);

			const answer = await call(signIn(PLATFORM_ADMIN), '/me');

			expect(answer.body).toMatchObject({ roles: ['platform-admin'], organizations: [] });
			expect(directory.requests.length).toBe(before);
		});
	});

	describe('how it asks ldap-rest', () => {
		it('signs each request with the platform credential and reads, the two routes only', async () => {
			await call(signIn(OLGA), '/me');
			await call(signIn(OLGA), '/organizations/acme');

			expect(directory.requests.length).toBeGreaterThan(0);
			expect(directory.requests.filter(({ authenticated }) => !authenticated)).toEqual([]);
			expect(
				directory.requests.filter(
					({ method, path }) =>
						method !== 'GET' ||
						!/^\/api\/v1\/(users\/[^/]+\/organizations|organizations\/[^/]+\/users)$/.test(path)
				)
			).toEqual([]);
		});

		it('says the platform does not answer, and not that a person has no role, once the answer it kept ends while ldap-rest does not answer', async () => {
			const known = signIn(ADAM);
			const unknown = signIn(MIA);
			expect((await call(known, '/me')).body).toMatchObject({ roles: ['organization-admin'] });
			directory.setAvailable(false);

			const whileKept = await call(known, '/me');
			await sleep((CACHE_SECONDS + 1) * 1_000);
			const answers = await Promise.all([call(known, '/me'), call(unknown, '/me')]);
			directory.setAvailable(true);
			const afterwards = await call(known, '/me');

			expect(whileKept.body).toMatchObject({ roles: ['organization-admin'] });
			expect(answers.map(({ status }) => status)).toEqual([503, 503]);
			expect(answers[0]?.body).toEqual({ error: 'unavailable' });
			expect(afterwards.body).toMatchObject({ roles: ['organization-admin'] });
		}, 30_000);

		it('says the same when ldap-rest refuses the credential, whose secret no log holds', async () => {
			directory.revokeCredential();

			const answer = await call(signIn(RAY), '/me');
			directory.restoreCredential();

			expect(answer).toEqual({ status: 503, body: { error: 'unavailable' } });
			expect(directory.requests.at(-1)?.authenticated).toBe(false);
			// The log tells what failed by its kind and its status, and nothing of the request.
			expect(platform.findLogLines('console directory failed').at(-1)).toMatchObject({
				error: { type: 'LdapRestError', code: 'refused', status: 401 }
			});
		}, 30_000);

		it('lets a person sign out while ldap-rest does not answer', async () => {
			const token = signIn(OLGA);
			directory.setAvailable(false);

			const answer = await call(token, '/logout', 'POST');

			expect(answer.status).toBe(204);
		});
	});

	describe('the answer it keeps', () => {
		it('asks ldap-rest once for the organizations of an address while it keeps the answer, whatever the case', async () => {
			const person: FakePerson = { email: 'Zoe.Initech@Initech.Example.Test', name: ZOE.name };
			const before = countRequests('organizations of an address');

			await Promise.all([call(signIn(ZOE), '/me'), call(signIn(ZOE), '/me')]);
			await call(signIn(person), '/me');
			await call(signIn(ZOE), '/organizations/initech');

			expect(countRequests('organizations of an address') - before).toBe(1);
		});

		it('keeps access to a person ldap-rest stops listing for the few minutes it keeps its answer, and not longer', async () => {
			const token = signIn(PAUL);
			expect((await call(token, '/organizations/initrode')).status).toBe(200);

			directory.setRole('initrode', 'paul', 'member');
			const whileKept = await call(token, '/organizations/initrode');
			await sleep((CACHE_SECONDS + 1) * 1_000);
			const afterwards = await call(token, '/organizations/initrode');
			const me = await call(token, '/me');

			expect(whileKept.status).toBe(200);
			expect(afterwards).toEqual({ status: 403, body: { error: 'forbidden' } });
			expect(me.body).toMatchObject({ roles: [], organizations: [] });
		}, 30_000);
	});

	describe('an organization, as the console shows it', () => {
		const findAdmins = (body: unknown): readonly ListedAdmin[] => {
			const { admins } = body as { admins: { state: string; admins: readonly ListedAdmin[] } };
			expect(admins.state).toBe('listed');
			return admins.admins;
		};

		it("shows an organization admin their bridge's state, its tenants, and the organization's admins", async () => {
			const answer = await call(signIn(OLGA), '/organizations/acme');

			expect(answer.status).toBe(200);
			expect(answer.body).toEqual({
				id: 'acme',
				name: 'Acme Industries',
				domain: 'acme.example.test',
				bridge: { state: WAITING },
				tenants: { home: null, partners: [] },
				admins: {
					state: 'listed',
					admins: [
						{
							uid: 'adam',
							displayName: 'Adam Admin',
							mail: ADAM.email,
							role: 'admin',
							status: 'active'
						},
						{
							uid: 'dan',
							displayName: 'Dan Disabled',
							mail: 'dan.disabled@acme.example.test',
							role: 'admin',
							status: 'disabled'
						},
						{
							uid: 'legacy',
							displayName: 'legacy',
							mail: 'legacy.entry@acme.example.test',
							role: 'admin',
							status: 'active'
						},
						{
							uid: 'nameless',
							displayName: 'nameless',
							mail: 'nameless@acme.example.test',
							role: 'admin',
							status: 'active'
						},
						{
							uid: 'olga',
							displayName: 'Olga Owner',
							mail: 'olga.owner@acme.example.test',
							role: 'owner',
							status: 'active'
						}
					]
				}
			});
		});

		it("follows the pages of an organization's users, however many ldap-rest holds in one, and lists its owner and admins alone", async () => {
			directory.setMaxPageLimit(2);
			const before = countRequests('users of an organization');

			const answer = await call(signIn(PLATFORM_ADMIN), '/organizations/big');
			directory.setMaxPageLimit(500);

			expect(findAdmins(answer.body).map(({ uid }) => uid)).toEqual(['bea', 'cat', 'eve']);
			expect(countRequests('users of an organization') - before).toBe(3);
			// It asks for the biggest page, in an order that holds from one page to the next.
			expect(
				directory.requests
					.filter(({ path }) => path.endsWith('/organizations/big/users'))
					.map(({ query }) => [query['page'], query['limit'], query['sortBy']])
			).toEqual([
				['1', '500', 'uid'],
				['2', '500', 'uid'],
				['3', '500', 'uid']
			]);
		});

		it('lets through the uid, the display name, the address, the role and the status of each admin, and nothing else', async () => {
			const answer = await call(signIn(OLGA), '/organizations/acme');

			const [first] = findAdmins(answer.body);
			expect(Object.keys(first ?? {}).toSorted()).toEqual([
				'displayName',
				'mail',
				'role',
				'status',
				'uid'
			]);
			const text = JSON.stringify(answer.body);
			expect(directory.secrets.length).toBeGreaterThan(0);
			expect(directory.secrets.filter((secret) => text.includes(secret))).toEqual([]);
			// The technical account is no admin of the organization's people.
			expect(findAdmins(answer.body).map(({ uid }) => uid)).not.toContain('tim');
		});

		it('says an organization has no bridge, and no tenants, when it has none', async () => {
			const answer = await call(signIn(GINA), '/organizations/globex');

			expect(answer.body).toMatchObject({
				id: 'globex',
				bridge: null,
				tenants: { home: null, partners: [] },
				admins: { state: 'listed', admins: [{ uid: 'gina', role: 'owner' }] }
			});
		});

		it('still shows the organization when ldap-rest cannot give the admins, without letting what it did give through', async () => {
			const token = signIn(MARY);
			expect((await call(token, '/me')).status).toBe(200);
			directory.answerNextUsersMalformed();

			const answer = await call(token, '/organizations/shaky');

			expect(answer.status).toBe(200);
			expect(answer.body).toMatchObject({
				id: 'shaky',
				bridge: null,
				admins: { state: 'unavailable' }
			});
			const text = JSON.stringify(answer.body);
			expect(directory.secrets.filter((secret) => text.includes(secret))).toEqual([]);
		});
	});

	describe("an organization's scope", () => {
		it("lets a platform admin open any organization's screens, those the directory does not list included", async () => {
			const token = signIn(PLATFORM_ADMIN);

			const acme = await call(token, '/organizations/acme');
			const globex = await call(token, '/organizations/globex');
			const unknown = await call(token, '/organizations/nowhere');

			expect(acme.status).toBe(200);
			// The directory's two reads name no organization from its id: a platform admin gets its
			// domain from its bridge, which is the server name of its homeserver.
			expect(acme.body).toMatchObject({
				id: 'acme',
				name: null,
				domain: 'acme.example.test',
				bridge: { state: WAITING }
			});
			expect(globex.body).toMatchObject({ id: 'globex', name: null, domain: null, bridge: null });
			expect(unknown).toEqual({ status: 404, body: { error: 'not found' } });
		});

		it("turns an organization admin away from another organization's screens, whatever the route", async () => {
			const olga = signIn(OLGA);
			const gina = signIn(GINA);
			const paths = [
				'/organizations/globex',
				'/organizations/globex/',
				'/organizations/globex/tenants',
				'/organizations/globex/an/unknown/route'
			];

			const olgaAnswers = await Promise.all(paths.map((path) => call(olga, path)));
			// A write is refused at the organization's own address as at any path under it.
			const writes = await Promise.all(
				['POST', 'PUT', 'PATCH', 'DELETE'].flatMap((method) => [
					call(olga, '/organizations/globex', method),
					call(olga, '/organizations/globex/tenants', method)
				])
			);
			const ginaAnswer = await call(gina, '/organizations/acme');

			for (const answer of [...olgaAnswers, ...writes, ginaAnswer]) {
				expect(answer).toEqual({ status: 403, body: { error: 'forbidden' } });
			}
			// Their own organization's unknown routes are not found, not forbidden.
			expect((await call(olga, '/organizations/acme/an/unknown/route')).status).toBe(404);
		});

		it('turns away a person without a role, and does not tell an organization that exists from one that does not', async () => {
			const answers = await Promise.all(
				[MIA, NOBODY].flatMap((person) => {
					const token = signIn(person);
					return ['/organizations/acme', '/organizations/nowhere', '/organizations/Acme'].map(
						(path) => call(token, path)
					);
				})
			);

			expect(answers.map(({ status }) => status)).toEqual([403, 403, 403, 403, 403, 403]);
		});

		it('refuses what the address of an organization says though it is no id, and logs none of it', async () => {
			const olga = signIn(OLGA);
			const paths = ['/organizations/someone@example.test', '/organizations/.hidden'];

			const answers = await Promise.all(paths.map((path) => call(olga, path)));
			const asPlatformAdmin = await call(signIn(PLATFORM_ADMIN), paths[0] ?? '');

			// The afterEach looks for an address in the platform's log lines.
			expect(answers).toEqual(paths.map(() => ({ status: 403, body: { error: 'forbidden' } })));
			expect(asPlatformAdmin).toEqual({ status: 404, body: { error: 'not found' } });
		});

		it('answers 401 to a request without a token, whatever its method and path, before it looks at the organization', async () => {
			const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
			const paths = ['/organizations/acme', '/organizations/acme/tenants', '/organizations/acme/'];

			const answers = await Promise.all(
				methods.flatMap((method) =>
					paths.map(async (path) => {
						const answer = await fetch(`${platform.publicUrl}/console/api${path}`, { method });
						return answer.status;
					})
				)
			);

			expect(answers).toEqual(answers.map(() => 401));
		});

		it('does not ask ldap-rest for the access of a platform admin to an organization', async () => {
			const token = signIn(PLATFORM_ADMIN);
			const before = countRequests('organizations of an address');

			await call(token, '/organizations/acme');

			expect(countRequests('organizations of an address')).toBe(before);
		});

		it("says the platform does not answer on an organization's route too, to a person whose access it cannot ask for", async () => {
			const token = signIn(RAY);
			directory.setAvailable(false);

			const answer = await call(token, '/organizations/acme');

			expect(answer).toEqual({ status: 503, body: { error: 'unavailable' } });
		});

		it('opens an organization that has a bridge to a platform admin while ldap-rest does not answer, and says its admins cannot be listed', async () => {
			await createBridge(platform, 'bridged');
			const token = signIn(PLATFORM_ADMIN);
			directory.setAvailable(false);

			const answer = await call(token, '/organizations/bridged');

			expect(answer.status).toBe(200);
			expect(answer.body).toMatchObject({
				id: 'bridged',
				bridge: { state: WAITING },
				admins: { state: 'unavailable' }
			});
		});

		it('tells a platform admin that the platform does not answer, and not that an organization does not exist, when only ldap-rest could say it does', async () => {
			const token = signIn(PLATFORM_ADMIN);
			directory.setAvailable(false);

			const answer = await call(token, '/organizations/quiet');

			expect(answer).toEqual({ status: 503, body: { error: 'unavailable' } });
		});
	});
});

describe("the platform's directory settings", () => {
	let workplace: FakeWorkplace;
	let sso: FakeSso;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
		sso = await startFakeSso();
	}, 120_000);

	afterAll(async () => {
		await workplace?.close();
		await sso?.close();
	});

	interface RefusedSettings {
		readonly refused: string;
		readonly settings: Readonly<Record<string, string>>;
		readonly key: string;
		readonly problem: string;
	}

	// The platform names the setting and what is wrong with it, never its value.
	it.each<RefusedSettings>([
		{
			refused: 'an address without a credential',
			settings: { LDAP_REST_URL: 'http://ldap-rest.example.test' },
			key: 'LDAP_REST_HMAC_SECRET',
			problem: 'Required with LDAP_REST_URL'
		},
		{
			refused: 'an address that holds a path, which the signature of a request does not cover',
			settings: {
				LDAP_REST_URL: 'http://ldap-rest.example.test/ldap',
				LDAP_REST_HMAC_SECRET: 'a-secret-nobody-can-guess'
			},
			key: 'LDAP_REST_URL',
			problem: 'Holds more than an origin'
		},
		{
			refused: 'a credential without an address',
			settings: { LDAP_REST_HMAC_SECRET: 'a-secret-nobody-can-guess' },
			key: 'LDAP_REST_URL',
			problem: 'Required with LDAP_REST_HMAC_SECRET'
		},
		{
			refused: 'a service id that holds a colon, which splits the credential the server reads',
			settings: {
				LDAP_REST_URL: 'http://ldap-rest.example.test',
				LDAP_REST_HMAC_SECRET: 'a-secret-nobody-can-guess',
				LDAP_REST_SERVICE_ID: 'a:service'
			},
			key: 'LDAP_REST_SERVICE_ID',
			problem: 'Holds a colon or a space'
		},
		{
			refused: 'a secret that holds a colon, which the server would cut short',
			settings: {
				LDAP_REST_URL: 'http://ldap-rest.example.test',
				LDAP_REST_HMAC_SECRET: 'a-secret:nobody-can-guess'
			},
			key: 'LDAP_REST_HMAC_SECRET',
			problem: 'Holds a colon or a space'
		},
		{
			refused: 'a cache that lasts more than five minutes',
			settings: {
				LDAP_REST_URL: 'http://ldap-rest.example.test',
				LDAP_REST_HMAC_SECRET: 'a-secret-nobody-can-guess',
				LDAP_REST_CACHE_SECONDS: '301'
			},
			key: 'LDAP_REST_CACHE_SECONDS',
			problem: 'Too big: expected number to be <=300'
		}
	])(
		'stops at startup on $refused',
		async ({ settings, key, problem }) => {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, {
					console: { sso, platformAdmins: [] },
					settings
				})
			).rejects.toThrow(new RegExp(`"key":"${key}","problem":"${problem}"`));
		},
		120_000
	);
});

describe('the console API of a platform that has no directory', () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	beforeAll(async () => {
		sso = await startFakeSso();
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [PLATFORM_ADMIN.email] }
		});
		await createBridge(platform, 'acme');
	}, 180_000);

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('opens an organization that has a bridge to a platform admin, and says that no directory lists its admins', async () => {
		const token = sso.signIn(PLATFORM_ADMIN).accessToken;

		const answer = await callConsole(platform, token, '/organizations/acme');

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({
			id: 'acme',
			bridge: { state: WAITING },
			admins: { state: 'unconfigured' }
		});
	});

	it('finds no organization that has no bridge, since nothing else could tell of it', async () => {
		const token = sso.signIn(PLATFORM_ADMIN).accessToken;

		const answer = await callConsole(platform, token, '/organizations/nowhere');

		expect(answer).toEqual({ status: 404, body: { error: 'not found' } });
	});

	it('gives no organization admin the console, whoever the directory would have listed', async () => {
		const token = sso.signIn(OLGA).accessToken;

		const answer = await callConsole(platform, token, '/me');

		expect(answer.body).toMatchObject({ roles: [], organizations: [] });
	});
});
