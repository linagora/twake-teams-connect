import type { FastifyRequest } from 'fastify';

import type { ConsolePerson, PlatformAdminRole } from './identity.js';

declare module 'fastify' {
	interface FastifyRequest {
		caller: Caller | null;
	}
}

// What calls the platform's API for people: the console, which signs a person in through Twake's
// single sign-on, and Twake Pro and the Twake dashboard (ADR 0012), which call with a token of their
// own and name the person who acts.
export type Application = 'console' | 'dashboard' | 'twake-pro';

// A person signed in to the console, whose subject and address the single sign-on gave.
export interface ConsoleCaller {
	readonly application: 'console';
	readonly address: string;
	readonly subject: string;
	readonly roles: readonly PlatformAdminRole[];
}

// A person another application names by their address, if it names anyone: they have no single
// sign-on subject.
export interface ApplicationCaller {
	readonly application: Exclude<Application, 'console'>;
	readonly address: string | null;
	readonly subject: null;
	readonly roles: readonly PlatformAdminRole[];
}

// Who a call to the platform's API for people comes from. The organization's scope, the reads and
// the changes take a caller, never a person the console signed in, so that every application is
// served by the same code (docs/decisions.md, 2026-12-21, #328). Its roles are those that the
// platform's own settings give, which are a platform admin's: an organization admin's depend on the
// directory, which `context.fetchAccess` asks for the routes that need it.
export type Caller = ConsoleCaller | ApplicationCaller;

// The caller a person signed in to the console is.
export function makeConsoleCaller(person: ConsolePerson): ConsoleCaller {
	return {
		application: 'console',
		address: person.email,
		subject: person.subject,
		roles: person.roles
	};
}

// The caller a route behind `context.requireCaller` answers to.
export function getCaller(request: FastifyRequest): Caller {
	if (request.caller === null) throw new Error('The route does not require a caller');
	return request.caller;
}
