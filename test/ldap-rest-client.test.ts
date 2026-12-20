import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { makeLdapRest, type LdapRest } from '../src/platform/directory/ldap-rest.js';
import { startFakeLdapRest, type FakeLdapRest } from './harness/fake-ldap-rest.js';

// The platform's client of ldap-rest at its own interface, against the fake that checks each
// signature over the path and the query exactly as the server receives them. The console's routes
// ask it for the organizations of an address and for a search of an organization's users, with the
// characters that URL parsing and encoding would change.
describe("the platform's client of ldap-rest", () => {
	let directory: FakeLdapRest;
	let client: LdapRest;

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory([
			{
				id: 'acme',
				name: 'Acme',
				domain: 'acme.example.test',
				users: [
					{
						uid: 'obrien',
						displayName: "Seán O'Brien",
						mail: "o'brien+tag@acme.example.test",
						role: 'owner'
					},
					{ uid: 'plus', displayName: 'A+B & C', mail: 'a+b@acme.example.test', role: 'member' }
				]
			}
		]);
		client = makeLdapRest({
			url: directory.url,
			serviceId: directory.serviceId,
			secret: directory.secret,
			cacheMs: 0
		});
	});

	afterAll(async () => {
		await directory?.close();
	});

	it('signs a search whatever the characters it holds, and finds the people it names', async () => {
		const searches = [
			{ search: "O'Brien", found: ['obrien'] },
			{ search: 'Seán', found: ['obrien'] },
			{ search: 'a+b', found: ['plus'] },
			{ search: 'A+B & C', found: ['plus'] },
			{ search: 'é à ü', found: [] },
			{ search: '100%', found: [] },
			{ search: '~tilde', found: [] },
			{ search: '(paren)*', found: [] },
			{ search: 'a/b?c#d', found: [] }
		];

		for (const { search, found } of searches) {
			const before = directory.requests.length;
			const page = await client.fetchUsers('acme', { page: 1, limit: 500, search });

			expect(directory.requests.slice(before).map(({ authenticated }) => authenticated)).toEqual([
				true
			]);
			expect(page?.users.map(({ uid }) => uid)).toEqual(found);
		}
	});

	it('signs the organizations of an address that holds characters to encode', async () => {
		const before = directory.requests.length;

		const organizations = await client.fetchOrganizationsOf("o'brien+tag@acme.example.test");

		expect(directory.requests.slice(before).map(({ authenticated }) => authenticated)).toEqual([
			true
		]);
		expect(organizations.map(({ id }) => id)).toEqual(['acme']);
	});

	it('reads a search that ldap-rest refuses as a failure, with the status it answered', async () => {
		await expect(
			client.fetchUsers('acme', { page: 1, limit: 500, search: 'a' })
		).rejects.toMatchObject({ kind: 'failed', statusCode: 400 });
	});

	it('answers nothing for an organization that ldap-rest does not know', async () => {
		expect(await client.fetchUsers('nowhere', { page: 1, limit: 500 })).toBeNull();
	});
});
