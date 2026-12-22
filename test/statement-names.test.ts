import { describe, expect, it } from 'vitest';

import { fetchStatementNames } from '../src/platform/applications/statement-names.js';
import type { Directory } from '../src/platform/directory/directory.js';
import {
	LdapRestError,
	type DirectoryUser,
	type DirectoryUsersPage,
	type UsersQuery
} from '../src/platform/directory/ldap-rest.js';

function makeUser(uid: string, displayName: string, mail: string | null): DirectoryUser {
	return { uid, displayName, mail, role: 'member', status: 'active' };
}

interface FakeDirectory {
	readonly directory: Directory;
	readonly queries: UsersQuery[];
}

// A directory that answers the reads of one organization's users with the pages it is given, in
// order, and that fails the tests when anything else is read: a statement reads the users, whole,
// and nothing else.
function makeDirectory(
	read: (query: UsersQuery) => Promise<DirectoryUsersPage | null>
): FakeDirectory {
	const queries: UsersQuery[] = [];
	const fail = (): never => {
		throw new Error('A statement reads the users of the organization and nothing else');
	};
	return {
		queries,
		directory: {
			fetchOrganizationsOf: fail,
			fetchAdmins: fail,
			fetchMatches: fail,
			fetchUsers: (_organizationId, query) => {
				queries.push(query);
				return read(query);
			}
		}
	};
}

function makePages(...pages: readonly (readonly DirectoryUser[])[]): FakeDirectory {
	return makeDirectory(async ({ page, limit }) => {
		const users = pages[page - 1];
		return users === undefined
			? null
			: { users, page, limit, total: pages.flat().length, hasNextPage: page < pages.length };
	});
}

const NO_FAILURE = (): void => undefined;

describe('the names of a statement', () => {
	it('names an account by the person whose address or uid it is, and nobody for an account that the directory does not list', async () => {
		const { directory } = makePages([
			makeUser('u100', 'Anna Smith', 'anna.smith@acme.example.com'),
			makeUser('bob', 'Bob Brown', null)
		]);

		const names = await fetchStatementNames(
			directory,
			'acme',
			[
				'@anna.smith:acme.example.com',
				'@u100:acme.example.com',
				'@bob:acme.example.com',
				'@eve:acme.example.com'
			],
			NO_FAILURE
		);

		expect(names.state).toBe('available');
		expect(names.findName('@anna.smith:acme.example.com')).toBe('Anna Smith');
		expect(names.findName('@u100:acme.example.com')).toBe('Anna Smith');
		expect(names.findName('@bob:acme.example.com')).toBe('Bob Brown');
		expect(names.findName('@eve:acme.example.com')).toBeNull();
		expect(names.findName('not an account')).toBeNull();
	});

	it('names an account by the person whose address it is rather than the one whose uid it is, as the allowlist does', async () => {
		const { directory } = makePages([
			makeUser('bob', 'Bob by uid', 'robert@acme.example.com'),
			makeUser('bob2', 'Bob by address', 'bob@acme.example.com')
		]);

		const names = await fetchStatementNames(
			directory,
			'acme',
			['@bob:acme.example.com'],
			NO_FAILURE
		);

		expect(names.findName('@bob:acme.example.com')).toBe('Bob by address');
	});

	it('reads the organization a page at a time, whole, with no search, whatever the number of accounts', async () => {
		const { directory, queries } = makePages(
			[makeUser('adam', 'Adam Admin', 'adam@acme.example.com')],
			[makeUser('mia', 'Mia Member', 'mia@acme.example.com')],
			[makeUser('rob', 'Rob Brown', 'rob@acme.example.com')]
		);

		const names = await fetchStatementNames(
			directory,
			'acme',
			['@adam:acme.example.com', '@mia:acme.example.com', '@rob:acme.example.com'],
			NO_FAILURE
		);

		expect(queries).toEqual([
			{ page: 1, limit: 500 },
			{ page: 2, limit: 500 },
			{ page: 3, limit: 500 }
		]);
		expect(names.findName('@rob:acme.example.com')).toBe('Rob Brown');
	});

	it('reads nothing for a statement that has no account, and names nobody without a directory', async () => {
		const { directory, queries } = makePages([]);

		const none = await fetchStatementNames(directory, 'acme', [], NO_FAILURE);
		const unconfigured = await fetchStatementNames(
			null,
			'acme',
			['@adam:acme.example.com'],
			NO_FAILURE
		);

		expect(queries).toEqual([]);
		expect(none.state).toBe('available');
		expect(unconfigured.state).toBe('unconfigured');
		expect(unconfigured.findName('@adam:acme.example.com')).toBeNull();
	});

	it('says the directory does not know an organization that it has none of', async () => {
		const { directory } = makePages();

		const names = await fetchStatementNames(
			directory,
			'acme',
			['@adam:acme.example.com'],
			NO_FAILURE
		);

		expect(names.state).toBe('unknown');
		expect(names.findName('@adam:acme.example.com')).toBeNull();
	});

	it('says the directory does not answer, names nobody and reports the failure, when a read fails', async () => {
		const failures: LdapRestError[] = [];
		const { directory } = makeDirectory(async () => {
			throw new LdapRestError('unreachable', null, 'ECONNREFUSED');
		});

		const names = await fetchStatementNames(
			directory,
			'acme',
			['@adam:acme.example.com'],
			(error) => failures.push(error)
		);

		expect(names.state).toBe('unavailable');
		expect(names.findName('@adam:acme.example.com')).toBeNull();
		expect(failures.map(({ code }) => code)).toEqual(['unreachable:ECONNREFUSED']);
	});

	it('names nobody from a list that is not whole: an organization that goes after its first page, or that never ends', async () => {
		const failures: LdapRestError[] = [];
		const vanishing = makeDirectory(async ({ page, limit }) =>
			page === 1
				? {
						users: [makeUser('adam', 'Adam Admin', 'adam@acme.example.com')],
						page,
						limit,
						total: 2,
						hasNextPage: true
					}
				: null
		);
		const endless = makeDirectory(async ({ page, limit }) => ({
			users: [makeUser(`u${page}`, `Person ${page}`, null)],
			page,
			limit,
			total: 1_000_000,
			hasNextPage: true
		}));

		const first = await fetchStatementNames(
			vanishing.directory,
			'acme',
			['@adam:acme.example.com'],
			(error) => failures.push(error)
		);
		const second = await fetchStatementNames(
			endless.directory,
			'acme',
			['@u1:acme.example.com'],
			(error) => failures.push(error)
		);

		expect(first.state).toBe('unavailable');
		expect(first.findName('@adam:acme.example.com')).toBeNull();
		expect(second.state).toBe('unavailable');
		expect(second.findName('@u1:acme.example.com')).toBeNull();
		expect(endless.queries).toHaveLength(100);
		expect(failures.map(({ code }) => code)).toEqual(['failed', 'unreadable']);
	});

	it('does not hide a failure that is not the directory’s', async () => {
		const { directory } = makeDirectory(async () => {
			throw new TypeError('a bug');
		});

		await expect(
			fetchStatementNames(directory, 'acme', ['@adam:acme.example.com'], NO_FAILURE)
		).rejects.toThrow('a bug');
	});
});
