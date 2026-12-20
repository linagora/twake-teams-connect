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
// An admin of two organizations.
const SAM: FakePerson = { email: 'sam.both@both.example.test', name: 'Sam Both' };
// Someone the directory has not been asked about, for the tests that need its answer not kept.
const RAY: FakePerson = { email: 'ray.newcomer@elsewhere.example.test', name: 'Ray Newcomer' };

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
				{ uid: 'mia', displayName: 'Mia Member', mail: MIA.email, role: 'member' },
				{ uid: 'moe', displayName: 'Moe Moderator', mail: MOE.email, role: 'moderator' }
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
		}
	];
}

interface Answer {
	readonly status: number;
	readonly body: unknown;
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
	const call = async (accessToken: string, path: string, method = 'GET'): Promise<Answer> => {
		const answer = await fetch(`${platform.publicUrl}/console/api${path}`, {
			method,
			headers: { authorization: `Bearer ${accessToken}` }
		});
		const text = await answer.text();
		return { status: answer.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
	};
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

			expect(countRequests('organizations of an address') - before).toBe(1);
		});

		it('keeps access to a person ldap-rest stops listing for the few minutes it keeps its answer, and not longer', async () => {
			const token = signIn(PAUL);
			expect((await call(token, '/me')).body).toMatchObject({
				organizations: [{ id: 'initrode' }]
			});

			directory.setRole('initrode', 'paul', 'member');
			const whileKept = await call(token, '/me');
			await sleep((CACHE_SECONDS + 1) * 1_000);
			const afterwards = await call(token, '/me');

			expect(whileKept.body).toMatchObject({ roles: ['organization-admin'] });
			expect(afterwards.body).toMatchObject({ roles: [], organizations: [] });
		}, 30_000);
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
