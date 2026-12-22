import type { DirectoryState } from '../console/allowlist-people.js';
import type { OrganizationBridgeRead } from '../console/reads.js';
import type { Directory } from '../directory/directory.js';
import { LdapRestError, MIN_SEARCH_LENGTH, type DirectoryUser } from '../directory/ldap-rest.js';
import { findMatrixLocalpart, listMatrixLocalparts } from '../directory/matrix-accounts.js';
import type { MaskedAuthor } from '../trace/mask.js';
import type {
	OrganizationTracePage,
	OrganizationTraceRecord,
	OrganizationTraceTarget
} from '../trace/organization-page.js';
import type { OrganizationTracePeople } from '../trace/organization-people.js';

// What Twake Pro tells of an organization's trace is made of ids, which a person reads by a name
// where the platform knows one: a person's by what the directory lists them as, a tenant's while the
// organization's bridge holds it. Where it knows none, the name is null and the id is what is shown.
// What the mask hides is not here: the page that is named is the masked one.

export type NamedTraceAuthor =
	| { readonly kind: 'linagora' }
	| { readonly kind: 'person'; readonly address: string; readonly name: string | null };

export interface NamedTraceTarget extends OrganizationTraceTarget {
	readonly name: string | null;
}

export interface NamedTraceRecord extends Omit<OrganizationTraceRecord, 'author' | 'targets'> {
	readonly author: NamedTraceAuthor;
	readonly targets: readonly NamedTraceTarget[];
}

export interface NamedTracePage {
	readonly directory: DirectoryState;
	readonly records: readonly NamedTraceRecord[];
	readonly next: number | null;
}

export interface NamedTracePeople {
	readonly directory: DirectoryState;
	readonly people: readonly { readonly address: string; readonly name: string | null }[];
	readonly linagora: boolean;
}

// What the directory is asked, and what is done when it fails.
export interface TraceNaming {
	readonly directory: Directory | null;
	readonly organizationId: string;
	// Told once, for the first lookup that fails, so that the failure is logged and not repeated.
	readonly onFailure: (error: LdapRestError) => void;
}

// A search of the organization's people, which ldap-rest makes for each page of its branch: a few at
// a time keep the directory from a burst when a page names many people.
const LOOKUPS_AT_ONCE = 4;

interface Lookup {
	readonly text: string;
	readonly find: (matches: readonly DirectoryUser[]) => DirectoryUser | null;
	readonly names: Map<string, string>;
	readonly key: string;
}

export interface DirectoryNames {
	readonly state: DirectoryState;
	findAddressName(address: string): string | null;
	findAccountName(matrixUserId: string): string | null;
}

// The person of the matches whom the address is of, which the directory writes in any capitals.
function findAddressPerson(
	matches: readonly DirectoryUser[],
	address: string
): DirectoryUser | null {
	return matches.find((user) => user.mail?.toLowerCase() === address) ?? null;
}

// The person whose account the localpart names: the one whose address says it, before the one whose
// uid does, as the allowlist reads an entry back.
function findAccountPerson(
	matches: readonly DirectoryUser[],
	localpart: string
): DirectoryUser | null {
	return (
		matches.find((user) => listMatrixLocalparts(user)[0] === localpart) ??
		matches.find((user) => listMatrixLocalparts(user).includes(localpart)) ??
		null
	);
}

// Asks the organization's directory for the person of each address and each Matrix account, with a
// search for the address and for the account's localpart. It reads no organization's people whole,
// asks nothing for what it was not asked, and stops at the first failure and tells it. When the
// directory does not answer, no one is named: the state says why, and a partial answer is none.
export async function fetchDirectoryNames(
	{ directory, organizationId, onFailure }: TraceNaming,
	wanted: { readonly addresses: readonly string[]; readonly accounts: readonly string[] }
): Promise<DirectoryNames> {
	const addressNames = new Map<string, string>();
	const accountNames = new Map<string, string>();
	const makeNames = (state: DirectoryState): DirectoryNames => ({
		state,
		findAddressName: (address) => addressNames.get(address) ?? null,
		findAccountName: (matrixUserId) => accountNames.get(matrixUserId) ?? null
	});
	if (directory === null) return makeNames('unconfigured');
	let state: DirectoryState = 'available';
	const queue: Lookup[] = [
		...wanted.addresses
			.filter((address) => address.length >= MIN_SEARCH_LENGTH)
			.map((address) => ({
				text: address,
				find: (matches: readonly DirectoryUser[]) => findAddressPerson(matches, address),
				names: addressNames,
				key: address
			})),
		...wanted.accounts.flatMap((account): Lookup[] => {
			const localpart = findMatrixLocalpart(account);
			if (localpart === null || localpart.length < MIN_SEARCH_LENGTH) return [];
			return [
				{
					text: localpart,
					find: (matches) => findAccountPerson(matches, localpart),
					names: accountNames,
					key: account
				}
			];
		})
	];
	const fetchPerson = async ({ text, find, names, key }: Lookup): Promise<void> => {
		try {
			const matches = await directory.fetchMatches(organizationId, text);
			if (matches === null) {
				state = 'unknown';
				return;
			}
			const person = find(matches);
			if (person !== null) names.set(key, person.displayName);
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
	if (state !== 'available') {
		addressNames.clear();
		accountNames.clear();
	}
	return makeNames(state);
}

// The tenants the organization's bridge holds, by id, which a target names while it does.
export function makeTenantNames(
	bridge: Pick<OrganizationBridgeRead, 'home' | 'partners'> | null
): ReadonlyMap<string, string> {
	const tenants =
		bridge === null ? [] : [...(bridge.home === null ? [] : [bridge.home]), ...bridge.partners];
	return new Map(tenants.map(({ id, name }) => [id.toLowerCase(), name]));
}

// The addresses of the people a page tells, each once: only the people the mask tells are asked
// about.
function listAddresses(authors: readonly MaskedAuthor[]): string[] {
	return [
		...new Set(authors.flatMap((author) => (author.kind === 'person' ? [author.address] : [])))
	];
}

// The Matrix accounts that a page's targets name, each once.
function listAccounts(targets: readonly OrganizationTraceTarget[]): string[] {
	return [...new Set(targets.flatMap(({ kind, id }) => (kind === 'matrix-user' ? [id] : [])))];
}

export async function fetchNamedTracePage(
	naming: TraceNaming,
	page: OrganizationTracePage,
	tenantNames: ReadonlyMap<string, string>
): Promise<NamedTracePage> {
	const names = await fetchDirectoryNames(naming, {
		addresses: listAddresses(page.records.map(({ author }) => author)),
		accounts: listAccounts(page.records.flatMap(({ targets }) => targets))
	});
	const findTargetName = (target: OrganizationTraceTarget): string | null => {
		switch (target.kind) {
			case 'tenant':
				return tenantNames.get(target.id.toLowerCase()) ?? null;
			case 'matrix-user':
				return names.findAccountName(target.id);
			case 'connection':
				return null;
		}
	};
	const nameTarget = (target: OrganizationTraceTarget): NamedTraceTarget => ({
		kind: target.kind,
		id: target.id,
		name: findTargetName(target),
		change: target.change
	});
	return {
		directory: names.state,
		records: page.records.map((record) => ({
			id: record.id,
			at: record.at,
			author:
				record.author.kind === 'person'
					? {
							kind: 'person',
							address: record.author.address,
							name: names.findAddressName(record.author.address)
						}
					: { kind: 'linagora' },
			action: record.action,
			targets: record.targets.map(nameTarget),
			outcome: record.outcome
		})),
		next: page.next
	};
}

export async function fetchNamedTracePeople(
	naming: TraceNaming,
	people: OrganizationTracePeople
): Promise<NamedTracePeople> {
	const names = await fetchDirectoryNames(naming, { addresses: people.addresses, accounts: [] });
	return {
		directory: names.state,
		people: people.addresses.map((address) => ({
			address,
			name: names.findAddressName(address)
		})),
		linagora: people.linagora
	};
}
