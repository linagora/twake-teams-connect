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
		isOrganization(directoryOrganizations?.['own']) &&
		isOrganization(directoryOrganizations?.['other']) &&
		isOrganization(directoryOrganizations?.['unreadable']) &&
		isOrganization(directoryOrganizations?.['unknown']) &&
		isTenant(tenants?.['partner'])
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
