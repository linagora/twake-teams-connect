import type { Directory } from '../directory/directory.js';
import type { DirectoryOrganization } from '../directory/ldap-rest.js';
import type { Caller } from './caller.js';
import type { ConsoleRole } from './identity.js';

// What a caller may do: their roles and, for an organization admin, the organizations they
// administer, by id.
export interface ConsoleAccess {
	readonly roles: readonly ConsoleRole[];
	readonly organizations: readonly DirectoryOrganization[];
}

// Fetches a caller's access. It throws when the directory does not answer, which says nothing of
// the person: no role is given then, and none is taken away that the directory's answer kept.
export type FetchAccess = (caller: Caller) => Promise<ConsoleAccess>;

export function makeAccessFetcher(workplaceDirectory: Directory | null): FetchAccess {
	return async (caller) => {
		// A platform admin's scope is every organization, and the setting that names them is the
		// platform's own: they do not depend on the directory.
		if (caller.roles.includes('platform-admin')) {
			return { roles: ['platform-admin'], organizations: [] };
		}
		// A platform without the directory's credential has no organization admin, and a caller who
		// names nobody has no organization.
		if (workplaceDirectory === null || caller.address === null) {
			return { roles: [], organizations: [] };
		}
		const organizations = await workplaceDirectory.fetchOrganizationsOf(caller.address);
		return {
			roles: organizations.length === 0 ? [] : ['organization-admin'],
			organizations
		};
	};
}
