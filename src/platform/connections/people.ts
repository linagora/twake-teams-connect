import { z } from 'zod';

import { allowlistEntrySchema, allowlistSchema } from '../../config.js';
import { findServerName } from '../../infra/matrix-ids.js';
import type { ExpectedPerson } from '../schema.js';

// The people chosen with a connection URL (#511): the organization admin names them as they ask for the
// URL, before the bridge holds the tenant that an entry of the allowlist would name. They wait with the
// URL, and the tenant that connects through it gives them access in the save that joins it to the bridge.

type Allowlist = z.output<typeof allowlistSchema>;
type Entry = Allowlist[number];

// The bridge as the check of an ask reads it.
interface BridgeOfPeople {
	readonly serverName: string;
	readonly allowlist: unknown;
}

// A person whom an ask names. The address is null where the ask gives none: it is then the one of their
// entry on the allowlist, which every person who has an entry keeps.
export interface AskedPerson {
	readonly matrixUserId: string;
	readonly email: string | null;
}

// The people of an ask as a request's body gives them, where a mistyped key asks for nothing. What each
// value is worth is `checkAskedPeople`'s to say, which knows the bridge.
export const askedPeopleSchema = z.array(
	z
		.strictObject({ matrixUserId: z.string(), email: z.string().trim().optional() })
		.transform(({ matrixUserId, email = null }): AskedPerson => ({ matrixUserId, email }))
);

// What is wrong with a person of an ask, by their place in it and by the Matrix account that it names, in
// the words of the bridge's own checks.
export interface PersonIssue {
	readonly index: number;
	readonly matrixUserId: string;
	readonly field: 'matrixUserId' | 'email';
	readonly message: string;
}

export type CheckedPeople =
	| { readonly kind: 'valid'; readonly people: readonly ExpectedPerson[] }
	| { readonly kind: 'invalid'; readonly issues: readonly PersonIssue[] };

const personSchema = allowlistEntrySchema.pick({ matrixUserId: true, email: true });

function findEntry(allowlist: Allowlist, matrixUserId: string): Entry | null {
	return allowlist.find((entry) => entry.matrixUserId === matrixUserId) ?? null;
}

function hasSameAddress(one: ExpectedPerson, other: ExpectedPerson): boolean {
	return one.email.toLowerCase() === other.email.toLowerCase();
}

// Checks the people of an ask as the bridge checks the entries of an allowlist, so that none of them is
// one whom the bridge refuses once the tenant connects, when nobody is there to mend it. An address that
// is not the one of the person's entry is refused, since it would change the entry for the tenants that it
// names already.
export function checkAskedPeople(
	bridge: BridgeOfPeople,
	asked: readonly AskedPerson[]
): CheckedPeople {
	const allowlist = allowlistSchema.parse(bridge.allowlist);
	const people = asked.map(({ matrixUserId, email }) => ({
		matrixUserId,
		email: email ?? findEntry(allowlist, matrixUserId)?.email ?? ''
	}));
	const issues = people.flatMap((person, index) => {
		const issue = findIssue(person, people.slice(0, index), allowlist, bridge.serverName);
		return issue === null ? [] : [{ index, matrixUserId: person.matrixUserId, ...issue }];
	});
	return issues.length > 0 ? { kind: 'invalid', issues } : { kind: 'valid', people };
}

// The first thing that is wrong with a person, given those whom the ask names before them.
function findIssue(
	person: ExpectedPerson,
	before: readonly ExpectedPerson[],
	allowlist: Allowlist,
	serverName: string
): Pick<PersonIssue, 'field' | 'message'> | null {
	const [malformed] = personSchema.safeParse(person).error?.issues ?? [];
	if (malformed !== undefined) {
		return {
			field: malformed.path[0] === 'email' ? 'email' : 'matrixUserId',
			message: malformed.message
		};
	}
	if (findServerName(person.matrixUserId) !== serverName) {
		return { field: 'matrixUserId', message: "Not an account of the organization's server" };
	}
	if (before.some(({ matrixUserId }) => matrixUserId === person.matrixUserId)) {
		return { field: 'matrixUserId', message: 'Two entries for the same Matrix account' };
	}
	const entry = findEntry(allowlist, person.matrixUserId);
	if (entry !== null && !hasSameAddress(entry, person)) {
		return { field: 'email', message: 'Not the address of their entry' };
	}
	const isTaken = [...allowlist, ...before].some(
		(other) => other.matrixUserId !== person.matrixUserId && hasSameAddress(other, person)
	);
	return isTaken ? { field: 'email', message: 'Two entries with the same email address' } : null;
}

// The people of a URL as the allowlist has them now, which its page and the lists of the pending URLs tell
// and which its session gives access to: the address of a person who has an entry is their entry's, whatever
// they were chosen with. A person without one whose address another entry took since is left out, since no
// two entries have the same address.
export function computeExpectedPeople(
	allowlist: unknown,
	people: readonly ExpectedPerson[]
): readonly ExpectedPerson[] {
	if (people.length === 0) return [];
	const entries = allowlistSchema.parse(allowlist);
	return people.flatMap((person) => {
		const entry = findEntry(entries, person.matrixUserId);
		if (entry !== null) return [{ matrixUserId: person.matrixUserId, email: entry.email }];
		return entries.some((other) => hasSameAddress(other, person)) ? [] : [person];
	});
}

// The allowlist once the tenant joined the bridge through the URL: the entry of each of its people gains
// the tenant, by the name that entries name it by, and a person without an entry gets one that names this
// tenant alone.
export function computeAllowlistWithPeople(
	allowlist: Allowlist,
	people: readonly ExpectedPerson[],
	tenantName: string
): Allowlist {
	const expected = computeExpectedPeople(allowlist, people);
	const isExpected = ({ matrixUserId }: Entry): boolean =>
		expected.some((person) => person.matrixUserId === matrixUserId);
	return [
		...allowlist.map((entry) =>
			isExpected(entry)
				? { ...entry, tenants: [...new Set([...entry.tenants, tenantName])] }
				: entry
		),
		...expected
			.filter(({ matrixUserId }) => findEntry(allowlist, matrixUserId) === null)
			.map((person) => ({ ...person, tenants: [tenantName] }))
	];
}
