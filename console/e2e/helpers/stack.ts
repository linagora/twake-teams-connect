import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Person {
	readonly email: string;
	readonly name: string;
	// The subject the SSO gives them, where it is not their address.
	readonly subject?: string;
}

// An organization of the directory the stack runs, as the console shows it to its organization admin.
export interface StackOrganization {
	readonly id: string;
	readonly name: string;
	readonly domain: string;
}

// A tenant that the bridge of an organization holds, with two email domains.
export interface StackTenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomains: readonly [string, string];
}

// A tenant of the organization whose bridge runs, with one email domain.
export interface AllowlistTenant {
	readonly id: string;
	readonly name: string;
	readonly emailDomains: readonly string[];
}

// A person of that organization's directory: their name, their address, and the Matrix account that
// an entry of the allowlist names for them.
export interface DirectoryPerson {
	readonly name: string;
	readonly mail: string;
	readonly matrixUserId: string;
}

// The organization whose bridge runs, and whose allowlist the journeys keep
// (test/e2e-stack/allowlist-organization.ts).
export interface StackAllowlist {
	readonly organization: StackOrganization;
	readonly admin: Person;
	readonly homeTenant: AllowlistTenant;
	readonly partnerTenant: AllowlistTenant;
	// When the link that `people.linked` has in the partner tenant broke, in ISO 8601.
	readonly brokenAt: string;
	readonly people: {
		// On the allowlist: their link in the home tenant is made, and the one in the partner tenant broke.
		readonly linked: DirectoryPerson;
		// On the allowlist, with no link made.
		readonly unlinked: DirectoryPerson;
		// On the allowlist under the address of a guest account, in the partner tenant alone.
		readonly guest: DirectoryPerson & { readonly guestMail: string };
		// On the allowlist, and the directory lists no one with that account.
		readonly left: { readonly matrixUserId: string; readonly mail: string };
		// Not on the allowlist: whom a journey adds in each language, so that the two never meet.
		readonly toAdd: { readonly fr: DirectoryPerson; readonly en: DirectoryPerson };
		// Not on the allowlist: whom a journey picks and does not add, so that it finds them as they
		// were while the journeys that add run at once.
		readonly toPick: DirectoryPerson;
		// Not on the allowlist, and whose account is disabled.
		readonly disabled: DirectoryPerson;
		// A search that this many people match, which the directory lists ten at a time.
		readonly family: {
			readonly search: string;
			readonly size: number;
			readonly first: DirectoryPerson;
		};
	};
}

// Where the stack is, and who the SSO's page offers (test/e2e-stack/main.ts writes it).
export interface Stack {
	// The console's address, with its trailing slash.
	readonly consoleUrl: string;
	// The platform's public address, which the console and its API share.
	readonly platformUrl: string;
	// The fake SSO's.
	readonly ssoUrl: string;
	// Where a journey makes the organizations it needs (helpers/seed.ts).
	readonly controlUrl: string;
	// Microsoft's, which the Teams simulator plays: where a journey adds the tenants and the
	// administrators that a tenant admin connects with (helpers/microsoft.ts).
	readonly microsoftUrl: string;
	// The LINAGORA app's id, which the console gives a partner tenant's script as its `-AppId`.
	readonly microsoftAppId: string;
	// What the platform proposes for an organization's bridge, and an address where no homeserver answers.
	readonly organizations: {
		readonly homeserverUrlPattern: string;
		readonly twakeChatUrlPattern: string;
		readonly unreachableHomeserverUrl: string;
	};
	readonly persons: {
		readonly platformAdmin: Person;
		// The owner of the organization `directoryOrganizations.own`, whose bridge waits for its home tenant.
		readonly organizationAdmin: Person;
		// The owner of the organization `directoryOrganizations.other`, which has no bridge.
		readonly otherOrganizationAdmin: Person;
		// An admin of both organizations.
		readonly multiOrganizationAdmin: Person;
		// The owner of the organization `directoryOrganizations.unreadable`.
		readonly unreadableOrganizationAdmin: Person;
		// The directory fails whenever the platform asks it about them.
		readonly directoryUnreachable: Person;
		readonly outsider: Person;
		// The SSO cannot answer for their access tokens, so that the platform cannot tell who they are.
		readonly unreachable: Person;
		// The owner of the organization `allowlist.organization`, whose bridge runs.
		readonly allowlistAdmin: Person;
	};
	// The organizations of the fake directory that tells who administers each.
	readonly directoryOrganizations: {
		readonly own: StackOrganization;
		readonly other: StackOrganization;
		// The directory gives its users badly.
		readonly unreadable: StackOrganization;
		// It has a bridge and no entry in the directory.
		readonly unknown: StackOrganization;
	};
	readonly tenants: {
		// The partner tenant of the bridge of the organization `directoryOrganizations.own`.
		readonly partner: StackTenant;
	};
	readonly allowlist: StackAllowlist;
}

const STATE_FILE = fileURLToPath(new URL('../.stack/stack.json', import.meta.url));

function asRecord(value: unknown): Record<string, unknown> | null {
	return typeof value === 'object' && value !== null
		? Object.fromEntries(Object.entries(value))
		: null;
}

function isPerson(value: unknown): value is Person {
	const person = asRecord(value);
	return typeof person?.['email'] === 'string' && typeof person['name'] === 'string';
}

function isOrganization(value: unknown): value is StackOrganization {
	const organization = asRecord(value);
	return (
		typeof organization?.['id'] === 'string' &&
		typeof organization['name'] === 'string' &&
		typeof organization['domain'] === 'string'
	);
}

function isTenant(value: unknown): value is StackTenant {
	const tenant = asRecord(value);
	return (
		typeof tenant?.['id'] === 'string' &&
		typeof tenant['name'] === 'string' &&
		Array.isArray(tenant['emailDomains']) &&
		tenant['emailDomains'].length === 2 &&
		tenant['emailDomains'].every((domain: unknown) => typeof domain === 'string')
	);
}

function isAllowlistTenant(value: unknown): value is AllowlistTenant {
	const tenant = asRecord(value);
	return (
		typeof tenant?.['id'] === 'string' &&
		typeof tenant['name'] === 'string' &&
		Array.isArray(tenant['emailDomains']) &&
		tenant['emailDomains'].every((domain: unknown) => typeof domain === 'string')
	);
}

function isDirectoryPerson(value: unknown): value is DirectoryPerson {
	const person = asRecord(value);
	return (
		typeof person?.['name'] === 'string' &&
		typeof person['mail'] === 'string' &&
		typeof person['matrixUserId'] === 'string'
	);
}

function isStackAllowlist(value: unknown): value is StackAllowlist {
	const allowlist = asRecord(value);
	const people = asRecord(allowlist?.['people']);
	const toAdd = asRecord(people?.['toAdd']);
	const left = asRecord(people?.['left']);
	const family = asRecord(people?.['family']);
	const guest = asRecord(people?.['guest']);
	return (
		isOrganization(allowlist?.['organization']) &&
		isPerson(allowlist['admin']) &&
		isAllowlistTenant(allowlist['homeTenant']) &&
		isAllowlistTenant(allowlist['partnerTenant']) &&
		typeof allowlist['brokenAt'] === 'string' &&
		isDirectoryPerson(people?.['linked']) &&
		isDirectoryPerson(people['unlinked']) &&
		isDirectoryPerson(guest) &&
		typeof guest?.['guestMail'] === 'string' &&
		typeof left?.['matrixUserId'] === 'string' &&
		typeof left['mail'] === 'string' &&
		isDirectoryPerson(toAdd?.['fr']) &&
		isDirectoryPerson(toAdd['en']) &&
		isDirectoryPerson(people['toPick']) &&
		isDirectoryPerson(people['disabled']) &&
		typeof family?.['search'] === 'string' &&
		typeof family['size'] === 'number' &&
		isDirectoryPerson(family['first'])
	);
}

function isStack(value: unknown): value is Stack {
	const stack = asRecord(value);
	const persons = asRecord(stack?.['persons']);
	const organizations = asRecord(stack?.['organizations']);
	const directoryOrganizations = asRecord(stack?.['directoryOrganizations']);
	const tenants = asRecord(stack?.['tenants']);
	return (
		typeof stack?.['consoleUrl'] === 'string' &&
		typeof stack['platformUrl'] === 'string' &&
		typeof stack['ssoUrl'] === 'string' &&
		typeof stack['controlUrl'] === 'string' &&
		typeof stack['microsoftUrl'] === 'string' &&
		typeof stack['microsoftAppId'] === 'string' &&
		typeof organizations?.['homeserverUrlPattern'] === 'string' &&
		typeof organizations['twakeChatUrlPattern'] === 'string' &&
		typeof organizations['unreachableHomeserverUrl'] === 'string' &&
		isPerson(persons?.['platformAdmin']) &&
		isPerson(persons?.['organizationAdmin']) &&
		isPerson(persons?.['otherOrganizationAdmin']) &&
		isPerson(persons?.['multiOrganizationAdmin']) &&
		isPerson(persons?.['unreadableOrganizationAdmin']) &&
		isPerson(persons?.['directoryUnreachable']) &&
		isPerson(persons?.['outsider']) &&
		isPerson(persons?.['unreachable']) &&
		isPerson(persons['allowlistAdmin']) &&
		isOrganization(directoryOrganizations?.['own']) &&
		isOrganization(directoryOrganizations?.['other']) &&
		isOrganization(directoryOrganizations?.['unreadable']) &&
		isOrganization(directoryOrganizations?.['unknown']) &&
		isTenant(tenants?.['partner']) &&
		isStackAllowlist(stack['allowlist'])
	);
}

export function readStack(): Stack {
	let state: unknown;
	try {
		state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));
	} catch (error: unknown) {
		throw new Error('The stack is not running: start it with scripts/start.sh', { cause: error });
	}
	if (!isStack(state)) throw new Error(`${STATE_FILE} does not describe a stack`);
	return state;
}
