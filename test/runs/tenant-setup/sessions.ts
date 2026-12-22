import { RunProblem } from './command.js';
import type { AppName } from './settings.js';

// A person signed in through one of the apps. The access token is here and nowhere else: it never
// goes to a file, to the output or to a log, and the run never reads it.
export interface Session {
	readonly name: string;
	readonly app: AppName;
	// The tenant the sign-in named, or else the one the account's ID token names, or null.
	readonly tenantId: string | null;
	readonly accessToken: string;
	// What the token answer says the access token is valid for, or null where it said nothing.
	readonly grantedScopes: readonly string[] | null;
	// The account's object id, which only an ID token gives: null where the sign-in did not ask for one.
	readonly userId: string | null;
	readonly expiresAtMs: number;
}

export interface NewSession {
	readonly name: string;
	readonly app: AppName;
	readonly tenantId: string | null;
	readonly accessToken: string;
	readonly grantedScopes: readonly string[] | null;
	readonly userId: string | null;
	readonly expiresInSeconds: number;
}

export function makeSession(input: NewSession): Session {
	const { expiresInSeconds, ...rest } = input;
	return { ...rest, expiresAtMs: Date.now() + expiresInSeconds * 1_000 };
}

export interface SessionStore {
	set(session: Session): void;
	// A session whose token is still good, or the problem that says why not.
	require(name: string): Session;
	forget(name: string): boolean;
	list(): readonly Session[];
}

export function makeSessionStore(): SessionStore {
	const sessions = new Map<string, Session>();
	return {
		set: (session) => {
			sessions.set(session.name, session);
		},
		require: (name) => {
			const session = sessions.get(name);
			if (session === undefined) {
				throw new RunProblem(`There is no session named ${name}: sign in first`);
			}
			if (session.expiresAtMs <= Date.now()) {
				sessions.delete(name);
				throw new RunProblem(`The token of session ${name} has expired: sign in again`);
			}
			return session;
		},
		forget: (name) => sessions.delete(name),
		list: () => [...sessions.values()]
	};
}
