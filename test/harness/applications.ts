import type { RunningPlatform } from './platform.js';
import { callService } from './service-process.js';

export interface ApplicationAnswer {
	readonly status: number;
	readonly body: unknown;
	readonly headers: Headers;
}

export interface ApplicationCallOptions {
	// The bearer token the call carries: none when it is left out.
	readonly token?: string;
	// The `x-actor` header as the call sends it, URL-encoded or not: none when it is left out.
	readonly actor?: string;
	readonly method?: string;
	// The JSON body the call sends: none when it is left out.
	readonly body?: unknown;
}

// An `x-actor` that names nobody the platform can use, as a call sends it: the header left out, an
// empty one, a name that is no address, an address that cannot be decoded, two addresses, and one
// longer than an address may be (RFC 5321's 254 characters).
export interface UnusableActor {
	readonly call: string;
	readonly actor: string | undefined;
}
export const UNUSABLE_ACTORS: readonly UnusableActor[] = [
	{ call: 'names nobody', actor: undefined },
	{ call: 'names an empty address', actor: '' },
	{ call: 'names what is no address', actor: 'olga' },
	{ call: 'names an address that cannot be decoded', actor: 'olga%E0%A4%A@example.com' },
	{ call: 'names two addresses', actor: 'olga%40example.com%2C%20rob%40example.com' },
	{ call: 'names an address that is too long', actor: `${'a'.repeat(255)}%40example.com` }
];

// What a call to the platform's internal listener answers, as Twake Pro and the Twake dashboard
// make it: the body is the JSON it answered, or its text when it answered none.
export async function callApplication(
	platform: Pick<RunningPlatform, 'internalUrl'>,
	path: string,
	options: ApplicationCallOptions = {}
): Promise<ApplicationAnswer> {
	const headers: Record<string, string> = {};
	if (options.token !== undefined) headers['authorization'] = `Bearer ${options.token}`;
	if (options.actor !== undefined) headers['x-actor'] = options.actor;
	if (options.body !== undefined) headers['content-type'] = 'application/json';
	const answer = await callService(`${platform.internalUrl}${path}`, {
		method: options.method ?? 'GET',
		headers,
		...(options.body === undefined ? {} : { body: JSON.stringify(options.body) })
	});
	const text = await answer.text();
	return { status: answer.status, body: parseBody(text), headers: answer.headers };
}

function parseBody(text: string): unknown {
	if (text === '') return null;
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return text;
	}
}
