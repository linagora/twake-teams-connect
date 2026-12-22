import { findMatchedPerson, type DirectoryState } from '../console/allowlist-people.js';
import { fetchEveryUser, type Directory } from '../directory/directory.js';
import { LdapRestError, type DirectoryUser } from '../directory/ldap-rest.js';
import { findMatrixLocalpart, listMatrixLocalparts } from '../directory/matrix-accounts.js';

// What the directory says of the people of a statement, by their Matrix accounts.
export interface StatementNames {
	// How the directory answered, as for the allowlist's people.
	readonly state: DirectoryState;
	// The person's name, null for one the directory does not list, and for everyone unless it answered.
	findName(matrixUserId: string): string | null;
}

function makeNoNames(state: DirectoryState): StatementNames {
	return { state, findName: () => null };
}

// Names the accounts from the organization's people, which it reads whole, a page at a time: a
// month of a big organization has hundreds of accounts, and a search for each would be as many
// reads of the directory. A person is the one whose account the allowlist's entry would name, as
// the allowlist finds them. A partial list is none: the state says the directory did not answer.
export async function fetchStatementNames(
	directory: Directory | null,
	organizationId: string,
	matrixUserIds: readonly string[],
	onFailure: (error: LdapRestError) => void
): Promise<StatementNames> {
	if (directory === null) return makeNoNames('unconfigured');
	if (matrixUserIds.length === 0) return makeNoNames('available');
	let users: readonly DirectoryUser[] | null;
	try {
		users = await fetchEveryUser(directory, organizationId);
	} catch (error: unknown) {
		if (!(error instanceof LdapRestError)) throw error;
		onFailure(error);
		return makeNoNames('unavailable');
	}
	if (users === null) return makeNoNames('unknown');
	const usersByLocalpart = new Map<string, DirectoryUser[]>();
	for (const user of users) {
		for (const localpart of listMatrixLocalparts(user)) {
			const same = usersByLocalpart.get(localpart);
			if (same === undefined) usersByLocalpart.set(localpart, [user]);
			else same.push(user);
		}
	}
	return {
		state: 'available',
		findName: (matrixUserId) => {
			const localpart = findMatrixLocalpart(matrixUserId);
			if (localpart === null) return null;
			return (
				findMatchedPerson(usersByLocalpart.get(localpart) ?? [], localpart)?.displayName ?? null
			);
		}
	};
}
