import type { RunningPlatform } from './platform.js';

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
}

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
	const answer = await fetch(`${platform.internalUrl}${path}`, {
		method: options.method ?? 'GET',
		headers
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
