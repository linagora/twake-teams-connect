import type { FakePerson, FakeSso, SignInOptions } from './fake-sso.js';
import type { RunningPlatform } from './platform.js';
import { callService } from './service-process.js';

// What the console's API answered: its status and its JSON body, null when it had none.
export interface ConsoleAnswer {
	readonly status: number;
	readonly headers: Headers;
	readonly body: unknown;
}

// A person signed in at the fake SSO, as the console's API sees them: calls with their access token.
export interface ConsoleSession {
	readonly accessToken: string;
	call(method: string, path: string, body?: unknown): Promise<ConsoleAnswer>;
}

// Signs people in at the SSO the platform checks their tokens with, and calls the console's API as
// they do, over the public listener. A token is a canary: the platform must never log one.
export function makeConsoleClient(
	platform: RunningPlatform,
	sso: FakeSso
): {
	readonly signIn: (person: FakePerson, options?: SignInOptions) => ConsoleSession;
	readonly callWithoutToken: (
		method: string,
		path: string,
		body?: unknown
	) => Promise<ConsoleAnswer>;
} {
	const call = async (
		accessToken: string | null,
		method: string,
		path: string,
		body?: unknown
	): Promise<ConsoleAnswer> => {
		const answer = await callService(`${platform.publicUrl}/console/api${path}`, {
			method,
			headers: {
				...(accessToken === null ? {} : { authorization: `Bearer ${accessToken}` }),
				...(body === undefined ? {} : { 'content-type': 'application/json' })
			},
			body: body === undefined ? undefined : JSON.stringify(body)
		});
		const text = await answer.text();
		return {
			status: answer.status,
			headers: answer.headers,
			body: text === '' ? null : (JSON.parse(text) as unknown)
		};
	};
	return {
		signIn: (person, options) => {
			const { accessToken } = sso.signIn(person, options);
			platform.logGuard.addCanary(accessToken);
			return {
				accessToken,
				call: (method, path, body) => call(accessToken, method, path, body)
			};
		},
		callWithoutToken: (method, path, body) => call(null, method, path, body)
	};
}
