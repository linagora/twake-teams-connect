import type { Directory } from '../directory/directory.js';
import {
	LdapRestError,
	MIN_SEARCH_LENGTH,
	type DirectoryStatus,
	type DirectoryUser
} from '../directory/ldap-rest.js';
import {
	deriveMatrixUserId,
	findMatrixLocalpart,
	listMatrixLocalparts,
	listMatrixUserIds
} from '../directory/matrix-accounts.js';
import type { OrganizationBridgeRead } from './reads.js';

// What the console tells of a person the directory lists, for picking them: who they are, how to
// write to them, the Matrix account a new entry would name for them, and whether the allowlist has
// them. Nothing else of their entry in the directory crosses.
export interface DirectoryPersonView {
	readonly matrixUserId: string;
	readonly displayName: string;
	readonly mail: string | null;
	readonly status: DirectoryStatus;
	readonly onAllowlist: boolean;
}

export function toDirectoryPersonView(
	user: DirectoryUser,
	bridge: Pick<OrganizationBridgeRead, 'serverName' | 'allowlistedUserIds'>
): DirectoryPersonView {
	return {
		matrixUserId: deriveMatrixUserId(user, bridge.serverName),
		displayName: user.displayName,
		mail: user.mail,
		status: user.status,
		onAllowlist: listMatrixUserIds(user, bridge.serverName).some((matrixUserId) =>
			bridge.allowlistedUserIds.has(matrixUserId)
		)
	};
}

// What the directory says of the person an allowlist entry names, by the entry's Matrix account.
export type EntryPerson =
	| {
			readonly state: 'listed';
			readonly displayName: string;
			readonly mail: string | null;
			readonly status: DirectoryStatus;
	  }
	// The directory answered and lists nobody with that account: the person left, or the entry was
	// never a person's.
	| { readonly state: 'not listed' }
	// The platform cannot tell: the directory did not answer, or the account is too short to search
	// for.
	| { readonly state: 'unknown' };

// How the directory answered the lookups: it did, it does not answer, it does not know the
// organization, or the platform has no credential for it.
export type DirectoryState = 'available' | 'unavailable' | 'unknown' | 'unconfigured';

export interface EntryPeople {
	readonly state: DirectoryState;
	findPerson(matrixUserId: string): EntryPerson;
}

// Each lookup is a search of the organization's branch, which ldap-rest makes for each page: a few
// at a time keep the directory from a burst when an allowlist is long.
const LOOKUPS_AT_ONCE = 4;

const UNKNOWN: EntryPerson = { state: 'unknown' };

interface Lookup {
	readonly matrixUserId: string;
	readonly localpart: string;
}

function toListedPerson(user: DirectoryUser): EntryPerson {
	return {
		state: 'listed',
		displayName: user.displayName,
		mail: user.mail,
		status: user.status
	};
}

// The person of the matches whose account the entry names: the one whose address says it, before
// the one whose uid does.
export function findMatchedPerson(
	matches: readonly DirectoryUser[],
	localpart: string
): DirectoryUser | null {
	return (
		matches.find((user) => listMatrixLocalparts(user)[0] === localpart) ??
		matches.find((user) => listMatrixLocalparts(user).includes(localpart)) ??
		null
	);
}

// What the directory says of the person an entry is set for: that it lists them, with the address it
// has for them, that it does not, or that it could not tell.
export type PersonListing =
	| { readonly kind: 'listed'; readonly mail: string | null }
	| { readonly kind: 'not listed' }
	| { readonly kind: 'unavailable' };

// Asks whether the directory lists the person of the Matrix account, with a search for the account's
// localpart as the lookups of an allowlist's entries make. An account too short to search for, and
// one that is no account, have no person to find.
export async function fetchListing(
	directory: Directory | null,
	organizationId: string,
	matrixUserId: string,
	onFailure: (error: LdapRestError) => void
): Promise<PersonListing> {
	const localpart = findMatrixLocalpart(matrixUserId);
	if (localpart === null || localpart.length < MIN_SEARCH_LENGTH) return { kind: 'not listed' };
	if (directory === null) return { kind: 'unavailable' };
	try {
		const matches = await directory.fetchMatches(organizationId, localpart);
		const person = matches === null ? null : findMatchedPerson(matches, localpart);
		return person === null ? { kind: 'not listed' } : { kind: 'listed', mail: person.mail };
	} catch (error: unknown) {
		if (!(error instanceof LdapRestError)) throw error;
		onFailure(error);
		return { kind: 'unavailable' };
	}
}

// What the directory says of the people whom a connection URL is asked for: the address it has for each
// that it lists, null where it has none, and the accounts of those it does not list; or that it could not
// tell.
export type PeopleListing =
	| {
			readonly kind: 'answered';
			readonly mails: ReadonlyMap<string, string | null>;
			readonly notListed: readonly string[];
	  }
	| { readonly kind: 'unavailable' };

// Asks whether the directory lists the people of these Matrix accounts, as `fetchListing` does for one: a
// few lookups at a time, which stop at the first failure.
export async function fetchPeopleListing(
	directory: Directory | null,
	organizationId: string,
	matrixUserIds: readonly string[],
	onFailure: (error: LdapRestError) => void
): Promise<PeopleListing> {
	const people = await fetchEntryPeople(directory, organizationId, matrixUserIds, onFailure);
	if (people.state === 'unavailable' || people.state === 'unconfigured') {
		return { kind: 'unavailable' };
	}
	const mails = new Map<string, string | null>();
	for (const matrixUserId of matrixUserIds) {
		const person = people.findPerson(matrixUserId);
		if (person.state === 'listed') mails.set(matrixUserId, person.mail);
	}
	return {
		kind: 'answered',
		mails,
		notListed: matrixUserIds.filter((matrixUserId) => !mails.has(matrixUserId))
	};
}

// Asks for the person of each Matrix account in the organization's directory with a search for the
// account's localpart, and tells who the directory no longer lists. It reads no organization's
// people whole, since the directory can be large, asks nothing of an empty list, and stops at the
// first failure and tells it. When the directory does not answer, no entry is named or flagged: the
// state says why.
export async function fetchEntryPeople(
	directory: Directory | null,
	organizationId: string,
	matrixUserIds: readonly string[],
	onFailure: (error: LdapRestError) => void
): Promise<EntryPeople> {
	const people = new Map<string, EntryPerson>();
	const findPerson = (matrixUserId: string): EntryPerson => people.get(matrixUserId) ?? UNKNOWN;
	if (directory === null) return { state: 'unconfigured', findPerson };
	let state: DirectoryState = 'available';
	const queue = matrixUserIds.flatMap((matrixUserId): Lookup[] => {
		const localpart = findMatrixLocalpart(matrixUserId);
		return localpart !== null && localpart.length >= MIN_SEARCH_LENGTH
			? [{ matrixUserId, localpart }]
			: [];
	});
	const fetchPerson = async ({ matrixUserId, localpart }: Lookup): Promise<void> => {
		try {
			const matches = await directory.fetchMatches(organizationId, localpart);
			if (matches === null) {
				state = 'unknown';
				return;
			}
			const person = findMatchedPerson(matches, localpart);
			people.set(matrixUserId, person === null ? { state: 'not listed' } : toListedPerson(person));
		} catch (error: unknown) {
			if (!(error instanceof LdapRestError)) throw error;
			if (state === 'available') onFailure(error);
			state = 'unavailable';
		}
	};
	const drainQueue = async (): Promise<void> => {
		for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
			if (state !== 'available') return;
			await fetchPerson(next);
		}
	};
	await Promise.all(Array.from({ length: Math.min(LOOKUPS_AT_ONCE, queue.length) }, drainQueue));
	// A partial answer is none: the state says the directory did not answer, and no entry shows a
	// name, as when it fails at the first.
	if (state !== 'available') people.clear();
	return { state, findPerson };
}
