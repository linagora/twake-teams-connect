import {
	findBridgeState,
	type Bridge,
	type OrganizationTenants,
	type Tenant
} from '@/domain/organization';

// What an organization admin keeps of the people who may link their Teams accounts, as the
// platform's console API tells it at GET /console/api/organizations/{id}/allowlist.

// Whether an internal user's link in a tenant is made, broken since a time, or not made.
export type LinkState =
	| { readonly state: 'made' }
	| { readonly state: 'broken'; readonly brokenAt: string }
	| { readonly state: 'not made' };

// A tenant an entry names, with the state of the person's link there.
export interface TenantLink {
	readonly id: string;
	readonly name: string;
	readonly link: LinkState;
}

export type AccountStatus = 'active' | 'disabled';

// What the directory says of the person an entry names, by the entry's Matrix account: it lists
// them, it lists nobody with that account (the person left), or the platform cannot tell.
export type EntryPerson =
	| {
			readonly state: 'listed';
			readonly displayName: string;
			readonly mail: string | null;
			readonly status: AccountStatus;
	  }
	| { readonly state: 'not listed' }
	| { readonly state: 'unknown' };

export interface AllowlistEntry {
	readonly matrixUserId: string;
	// The address the person's Teams accounts carry, which may be another than the directory's.
	readonly email: string;
	readonly person: EntryPerson;
	readonly tenants: readonly TenantLink[];
}

// How the directory answered the platform's lookups of the entries' people.
export type DirectoryState = 'available' | 'unavailable' | 'unknown' | 'unconfigured';

export interface Allowlist {
	// Null for an organization without a bridge.
	readonly bridge: Pick<Bridge, 'state'> | null;
	readonly tenants: OrganizationTenants;
	readonly directory: DirectoryState;
	readonly entries: readonly AllowlistEntry[];
}

// A person of the organization's directory, found by a search.
export interface DirectoryPerson {
	// The account a new entry would name for them.
	readonly matrixUserId: string;
	readonly displayName: string;
	readonly mail: string | null;
	readonly status: AccountStatus;
	readonly onAllowlist: boolean;
}

export interface DirectoryPage {
	readonly people: readonly DirectoryPerson[];
	readonly page: number;
	readonly hasNextPage: boolean;
}

// A search needs this many characters at least, which the directory's own search asks.
export const MIN_SEARCH_LENGTH = 2;
// And takes this many at most, which the platform's route takes.
export const MAX_SEARCH_LENGTH = 100;

export function isSearchable(text: string): boolean {
	return text.trim().length >= MIN_SEARCH_LENGTH;
}

// What an entry is set to: the address its Teams accounts carry, and the tenants where the person
// has one, by id.
export interface EntryValues {
	readonly email: string;
	readonly tenantIds: readonly string[];
}

// Why a value of an entry is wrong, as the console checks it where it is typed. The platform checks
// again.
export type EntryValueProblem = 'address' | 'tenants';

// The values that are wrong, each marked once.
export type EntryProblems = Partial<Record<EntryValueProblem, true>>;

const EMAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function checkEntryValues(values: EntryValues): EntryProblems {
	return {
		...(EMAIL_ADDRESS.test(values.email.trim()) ? {} : { address: true as const }),
		...(values.tenantIds.length > 0 ? {} : { tenants: true as const })
	};
}

// A tenant of the bridge, with the role it has in it.
export interface ConnectedTenant extends Tenant {
	readonly role: 'home' | 'partner';
}

// The tenants an entry may name, the home tenant first.
export function listConnectedTenants(tenants: OrganizationTenants): readonly ConnectedTenant[] {
	return [
		...(tenants.home === null ? [] : [{ ...tenants.home, role: 'home' as const }]),
		...tenants.partners.map((tenant) => ({ ...tenant, role: 'partner' as const }))
	];
}

// What a new entry is set to unless the organization admin changes it: the person's address in the
// directory, and every connected tenant.
export function computeDefaultValues(
	person: Pick<DirectoryPerson, 'mail'>,
	tenants: OrganizationTenants
): EntryValues {
	return {
		email: person.mail ?? '',
		tenantIds: listConnectedTenants(tenants).map(({ id }) => id)
	};
}

// What an entry is set to now, which an organization admin changes: its address, and the tenants it
// names that the bridge still holds.
export function computeEntryValues(entry: AllowlistEntry): EntryValues {
	return { email: entry.email, tenantIds: entry.tenants.map(({ id }) => id) };
}

// Whether the directory no longer lists the person an entry names, which the organization admin
// is shown so as to take them off.
export function isFlagged(entry: AllowlistEntry): boolean {
	return entry.person.state === 'not listed';
}

// What the screen warns of about the person an entry names: that the directory no longer lists them,
// or that their account is disabled, or nothing.
export function findEntryWarning(entry: AllowlistEntry): 'left' | 'disabled' | null {
	if (isFlagged(entry)) return 'left';
	return entry.person.state === 'listed' && entry.person.status === 'disabled' ? 'disabled' : null;
}

// Whether the directory gives the name of the person an entry names, which a person that it does
// not list, or that it cannot be asked about, has none of.
export function hasEntryName(entry: Pick<AllowlistEntry, 'person'>): boolean {
	return entry.person.state === 'listed';
}

// What an entry is called: the person's name where the directory gives it, else their Matrix
// account.
export function computeEntryName(entry: Pick<AllowlistEntry, 'matrixUserId' | 'person'>): string {
	return entry.person.state === 'listed' ? entry.person.displayName : entry.matrixUserId;
}

// The people the directory no longer lists first, since an organization admin has them to take off,
// then each group by name.
export function sortEntries(
	entries: readonly AllowlistEntry[],
	compareNames: (a: string, b: string) => number
): readonly AllowlistEntry[] {
	return entries.toSorted(
		(a, b) =>
			Number(isFlagged(b)) - Number(isFlagged(a)) ||
			compareNames(computeEntryName(a), computeEntryName(b))
	);
}

// Whether the bridge takes a change of its allowlist: it does while it runs, or keeps stopping,
// and not while it is made, waits for its home tenant or is deleted.
export function canChangeAllowlist(allowlist: Pick<Allowlist, 'bridge'>): boolean {
	const state = allowlist.bridge === null ? null : findBridgeState(allowlist.bridge);
	return state === 'running' || state === 'failing';
}

// Whether a person can be picked from the directory to be added: the bridge takes the change, and
// the platform has a directory that knows the organization. One that does not answer may answer the
// search, which says so.
export function canAddToAllowlist(allowlist: Pick<Allowlist, 'bridge' | 'directory'>): boolean {
	return (
		canChangeAllowlist(allowlist) &&
		allowlist.directory !== 'unconfigured' &&
		allowlist.directory !== 'unknown'
	);
}

// Why the bridge refused a change of an entry, in the words the platform tells them in: a word for
// each of its checks, which the console words itself.
export const REFUSAL_CODES = [
	'invalid email',
	'email taken',
	'no tenant',
	'unknown tenant',
	'foreign account',
	'malformed',
	'other'
] as const;
export type RefusalCode = (typeof REFUSAL_CODES)[number];

export function findRefusalCode(text: string): RefusalCode | null {
	return REFUSAL_CODES.find((code) => code === text) ?? null;
}

// How the platform ended a change of an entry: the bridge runs with it, or it did not take it.
export type AllowlistChange =
	| { readonly kind: 'applied'; readonly appliedAt: string }
	// The entry was as asked already, so that the bridge started nothing again.
	| { readonly kind: 'unchanged' }
	// The bridge refused it, for each of these words.
	| { readonly kind: 'refused'; readonly codes: readonly RefusalCode[] }
	// The organization has no bridge, or no such entry.
	| { readonly kind: 'not found' }
	// The directory does not list the person.
	| { readonly kind: 'not listed' }
	// The bridge does not run, in the state the platform tells.
	| { readonly kind: 'not running'; readonly state: string }
	// The directory did not answer, so that the platform could not tell the person is listed.
	| { readonly kind: 'directory unavailable' }
	// The bridge did not start again with the change, at this step, which the platform saved first or
	// did not.
	| { readonly kind: 'failed'; readonly step: string; readonly isSaved: boolean };

// A change that ended in the bridge running with the allowlist the person asked for.
export type DoneChange = Extract<AllowlistChange, { readonly kind: 'applied' | 'unchanged' }>;

// A change that did not end so, which the person is told why.
export type FailedChange = Exclude<AllowlistChange, DoneChange>;

export function isChangeDone(change: AllowlistChange): change is DoneChange {
	return change.kind === 'applied' || change.kind === 'unchanged';
}
