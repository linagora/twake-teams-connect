import {
	isDirectoryAdmin,
	LdapRestError,
	type DirectoryAdmin,
	type DirectoryOrganization,
	type DirectoryUser,
	type DirectoryUsersPage,
	type LdapRest,
	type UsersQuery
} from './ldap-rest.js';

// What the platform knows of Twake Workplace's directory, which tells it who administers each
// organization: ldap-rest's two reads, kept for a few minutes at most, so that the console asks it
// once for the calls that come together, and a person whom the directory stops listing loses what
// they had within that time. A read that fails is not kept, and nothing that was kept is given once
// its time ended, whether ldap-rest answers or not: access never outlives the cache.
export interface Directory {
	// The organizations an address is owner or admin of, by id. The address is compared in
	// lowercase, as the rest of the platform compares them.
	fetchOrganizationsOf(address: string): Promise<readonly DirectoryOrganization[]>;
	// The owner and the admins of an organization, in the order of their uid, or null when the
	// directory does not know the organization. It reads every page of the organization's users,
	// since ldap-rest has no filter by role.
	fetchAdmins(organizationId: string): Promise<readonly DirectoryAdmin[] | null>;
	// One page of an organization's users, optionally those a search matches, which people are
	// picked from: not kept, since each search is its own. Null when the directory does not know the
	// organization.
	fetchUsers(organizationId: string, query: UsersQuery): Promise<DirectoryUsersPage | null>;
	// Every person of an organization whom a search matches, which tells whether a person is still
	// listed without reading the organization's people whole: kept for the same few minutes, since
	// the allowlist asks for each of its entries together. Null when the directory does not know the
	// organization. A search that more people match than a few pages hold fails, since a person
	// missing from the answer would read as one who left.
	fetchMatches(organizationId: string, text: string): Promise<readonly DirectoryUser[] | null>;
}

// The biggest page ldap-rest gives on the development platform (read 2026-12-20): it gives fewer
// where its own setting is lower, and says so.
export const USERS_PAGE_LIMIT = 500;

// A search that names a person's account matches that person and a few others: 2500 people are
// more than any account's name matches.
const MAX_MATCH_PAGES = 5;

// ldap-rest fetches every user of an organization from OpenLDAP before it pages them, and the
// deployment's OpenLDAP stops at 1000 entries (`openldap/init/40-sizelimit.sh` of
// linagora/twake-workplace-private, read 2026-12-20): an organization has no more pages than this,
// and a server that never says its last one does not keep the platform reading.
const MAX_PAGES = 100;

// Every user of an organization, a page at a time, or those that a search matches: null when the
// directory does not know the organization. It throws ldap-rest's error when a read fails, and when
// the list runs past `maxPages` pages, since a person missing from a list that is not whole would
// read as one who left.
export async function fetchEveryUser(
	source: Pick<Directory, 'fetchUsers'>,
	organizationId: string,
	search?: string,
	maxPages: number = MAX_PAGES
): Promise<readonly DirectoryUser[] | null> {
	const users: DirectoryUser[] = [];
	for (let page = 1; page <= maxPages; page += 1) {
		const read = await source.fetchUsers(organizationId, {
			page,
			limit: USERS_PAGE_LIMIT,
			...(search === undefined ? {} : { search })
		});
		if (read === null) {
			if (page === 1) return null;
			// An organization that goes while it is read is one whose list is not whole.
			throw new LdapRestError('failed', 404);
		}
		users.push(...read.users);
		if (!read.hasNextPage) return users;
	}
	throw new LdapRestError('unreadable');
}

export interface DirectoryDeps {
	readonly ldapRest: LdapRest;
	readonly cacheMs: number;
}

interface Cached<T> {
	readonly value: T;
	readonly until: number;
}

// Answers kept for a time, by key, with one read for the calls that come together. An answer
// that `isCached` refuses is given, and read again by the next call.
function makeCache<T>(
	cacheMs: number,
	isCached: (value: T) => boolean
): (key: string, read: () => Promise<T>) => Promise<T> {
	const cached = new Map<string, Cached<T>>();
	const reading = new Map<string, Promise<T>>();
	const load = async (key: string, read: () => Promise<T>): Promise<T> => {
		try {
			const value = await read();
			const at = Date.now();
			for (const [other, each] of cached) {
				if (each.until <= at) cached.delete(other);
			}
			if (isCached(value)) cached.set(key, { value, until: at + cacheMs });
			return value;
		} finally {
			reading.delete(key);
		}
	};
	return async (key, read) => {
		const entry = cached.get(key);
		if (entry !== undefined && entry.until > Date.now()) return entry.value;
		cached.delete(key);
		let pending = reading.get(key);
		if (pending === undefined) {
			pending = load(key, read);
			reading.set(key, pending);
		}
		return pending;
	};
}

// Ids in the order of their characters, whatever the system's language.
function compareIds(a: DirectoryOrganization, b: DirectoryOrganization): number {
	if (a.id === b.id) return 0;
	return a.id < b.id ? -1 : 1;
}

export function makeDirectory({ ldapRest, cacheMs }: DirectoryDeps): Directory {
	const cacheOrganizations = makeCache<readonly DirectoryOrganization[]>(cacheMs, () => true);
	// An organization the directory does not know may be created a moment later.
	const cacheAdmins = makeCache<readonly DirectoryAdmin[] | null>(
		cacheMs,
		(admins) => admins !== null
	);
	const cacheMatches = makeCache<readonly DirectoryUser[] | null>(
		cacheMs,
		(matches) => matches !== null
	);

	const fetchAllMatches = (
		organizationId: string,
		text: string
	): Promise<readonly DirectoryUser[] | null> =>
		fetchEveryUser(ldapRest, organizationId, text, MAX_MATCH_PAGES);

	const fetchAllAdmins = async (
		organizationId: string
	): Promise<readonly DirectoryAdmin[] | null> => {
		const users = await fetchEveryUser(ldapRest, organizationId);
		return users === null ? null : users.filter(isDirectoryAdmin);
	};

	return {
		fetchOrganizationsOf: (address) => {
			const lowercase = address.toLowerCase();
			return cacheOrganizations(lowercase, async () =>
				(await ldapRest.fetchOrganizationsOf(lowercase)).toSorted(compareIds)
			);
		},
		fetchAdmins: (organizationId) =>
			cacheAdmins(organizationId, () => fetchAllAdmins(organizationId)),
		fetchUsers: (organizationId, query) => ldapRest.fetchUsers(organizationId, query),
		fetchMatches: (organizationId, text) =>
			cacheMatches(`${organizationId}\n${text.toLowerCase()}`, () =>
				fetchAllMatches(organizationId, text)
			)
	};
}
