// What a person may do in the console. A platform admin's scope is every organization, an
// organization admin's the organizations that Twake Workplace's directory lists them as owner or
// admin of.
export type Role = 'platform-admin' | 'organization-admin';

export const ROLES: readonly Role[] = ['platform-admin', 'organization-admin'];

// An organization an organization admin administers, as the platform tells it at
// GET /console/api/me.
export interface OrganizationRef {
	readonly id: string;
	readonly name: string;
	readonly domain: string | null;
}

// The person the SSO vouches for, as the platform tells them at GET /console/api/me.
export interface Person {
	readonly subject: string;
	readonly email: string;
	readonly name: string | null;
	readonly roles: readonly Role[];
	// The organizations an organization admin administers.
	readonly organizations: readonly OrganizationRef[];
}

export function hasRole(person: Person, role: Role): boolean {
	return person.roles.includes(role);
}

// A person the SSO vouches for who has no role is turned away: the console is for the organizations'
// admins.
export function isTurnedAway(person: Person): boolean {
	return person.roles.length === 0 && person.organizations.length === 0;
}

export function computeDisplayName(person: Person): string {
	return person.name ?? person.email;
}

// The organization of a person who administers one alone, which the console opens for them.
export function findOnlyOrganization(person: Person): OrganizationRef | null {
	const [only, ...others] = person.organizations;
	return only !== undefined && others.length === 0 && !hasRole(person, 'platform-admin')
		? only
		: null;
}

// The organization whose sections the navigation lists: the one the address names, when the person
// may open it, which a platform admin does for any, else the one organization that the person
// administers alone, so that a person turned away from another organization keeps their own.
export function findNavigatedOrganization(
	person: Person,
	addressedId: string | null
): { readonly id: string; readonly name: string | null } | null {
	const own = person.organizations.find(({ id }) => id === addressedId);
	if (own !== undefined) return { id: own.id, name: own.name };
	if (addressedId !== null && hasRole(person, 'platform-admin')) {
		return { id: addressedId, name: null };
	}
	const only = findOnlyOrganization(person);
	return only === null ? null : { id: only.id, name: only.name };
}
