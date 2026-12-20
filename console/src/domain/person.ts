// What a person may do in the console. A platform admin's scope is every organization.
export type Role = 'platform-admin';

export const ROLES: readonly Role[] = ['platform-admin'];

// The person the SSO vouches for, as the platform tells them at GET /console/api/me.
export interface Person {
	readonly subject: string;
	readonly email: string;
	readonly name: string | null;
	readonly roles: readonly Role[];
	// The organizations an organization admin administers.
	readonly organizations: readonly string[];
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
