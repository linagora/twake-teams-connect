import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Person {
	readonly email: string;
	readonly name: string;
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
		readonly outsider: Person;
		// The SSO cannot answer for their access tokens, so that the platform cannot tell who they are.
		readonly unreachable: Person;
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

function isStack(value: unknown): value is Stack {
	const stack = asRecord(value);
	const persons = asRecord(stack?.['persons']);
	const organizations = asRecord(stack?.['organizations']);
	return (
		typeof stack?.['consoleUrl'] === 'string' &&
		typeof stack['platformUrl'] === 'string' &&
		typeof stack['ssoUrl'] === 'string' &&
		typeof stack['controlUrl'] === 'string' &&
		typeof organizations?.['homeserverUrlPattern'] === 'string' &&
		typeof organizations['twakeChatUrlPattern'] === 'string' &&
		typeof organizations['unreachableHomeserverUrl'] === 'string' &&
		isPerson(persons?.['platformAdmin']) &&
		isPerson(persons?.['outsider']) &&
		isPerson(persons?.['unreachable'])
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
