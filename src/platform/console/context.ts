import type { FastifyReply, FastifyRequest } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import type { Directory } from '../directory/directory.js';
import type { LdapRestError } from '../directory/ldap-rest.js';
import type { ConsoleAccess, FetchAccess } from './access.js';
import type { Authenticate } from './authenticator.js';
import { getCaller } from './caller.js';
import type { ConsolePerson, PlatformAdminRole } from './identity.js';
import type { ConsolePlatform } from './platform.js';
import type { Revocations } from './revocations.js';
import type { SsoClient } from './sso.js';

declare module 'fastify' {
	interface FastifyRequest {
		person: ConsolePerson | null;
	}
}

// A route's hook, which answers the request itself when it lets nobody in.
export type RouteHook = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

// What the routes of the platform's API for people are given, whichever application calls them.
// They read the platform and change it through `platform` alone, and know the caller through the
// hooks.
export interface ApiContext {
	readonly logger: Logger;
	// What a route reads of the platform and changes in it, and nothing else of the platform's.
	readonly platform: ConsolePlatform;
	// Twake Workplace's directory, which tells who administers each organization: null while the
	// platform has no credential for it.
	readonly workplaceDirectory: Directory | null;
	// A route's hook: the caller is in `request.caller`, and a request without one is answered.
	readonly requireCaller: RouteHook;
	// The same, and a caller without the role gets 403.
	readonly requireRole: (role: PlatformAdminRole) => RouteHook;
	// The caller's roles and the organizations they administer, which depend on the directory for an
	// organization admin: it throws when the directory does not answer. A route that names an
	// organization does not call it: it goes behind the organization's scope (organization-routes.ts).
	readonly fetchAccess: FetchAccess;
}

// What every application's API is made from, whichever it is: the platform's own state and the
// directory, which its routes are given through the context.
export type ApiDeps = Pick<ApiContext, 'logger' | 'platform' | 'workplaceDirectory'>;

// What the console's API is made from: its own session, beside what every route is given.
export interface ConsoleApiDeps extends ApiDeps {
	readonly config: ConsoleConfig;
	readonly sso: SsoClient;
	readonly authenticate: Authenticate;
	readonly revocations: Revocations;
}

// What a console section's routes are given: the context of any application's routes, the console's
// own dependencies, and the hook that signs a person in.
export interface ConsoleApiContext extends ConsoleApiDeps, ApiContext {
	// A route's hook: the person the access token stands for is in `request.person`, and their
	// caller in `request.caller`; a request without a person gets 401, or 503 while the SSO does
	// not answer.
	readonly requirePerson: RouteHook;
}

// The hook that also answers 403 to a caller without the role, behind the hook that tells who calls.
export function makeRequireRole(requireCaller: RouteHook): (role: PlatformAdminRole) => RouteHook {
	return (role) => async (request, reply) => {
		await requireCaller(request, reply);
		if (reply.sent) return;
		if (!getCaller(request).roles.includes(role)) {
			await reply.code(403).send({ error: 'forbidden' });
		}
	};
}

// The person a route behind `requirePerson` answers to.
export function getPerson(request: FastifyRequest): ConsolePerson {
	if (request.person === null) throw new Error('The route does not require a person');
	return request.person;
}

// The access of the caller a route behind `requireCaller` answers to, or null once the route has
// answered 503 because the directory does not: the caller is no more refused than let in.
export async function requireAccess(
	context: ApiContext,
	request: FastifyRequest,
	reply: FastifyReply
): Promise<ConsoleAccess | null> {
	const caller = getCaller(request);
	try {
		return await context.fetchAccess(caller);
	} catch (error: unknown) {
		reportError(
			context.logger,
			error,
			{ requestId: request.id },
			`${caller.application} directory failed`
		);
		await reply.code(503).send({ error: 'unavailable' });
		return null;
	}
}

// Tells that the directory failed a lookup of the people that a route is about, with the request's id and
// the application the call comes through.
export function makeDirectoryFailureReporter(
	context: ApiContext,
	request: FastifyRequest,
	subject: 'allowlist' | 'connection'
): (error: LdapRestError) => void {
	const { application } = getCaller(request);
	return (error) => {
		reportError(
			context.logger,
			error,
			{ requestId: request.id },
			`${application} ${subject} directory failed`
		);
	};
}

// The access token of a request that carries one as a bearer token.
export function findBearerToken(request: FastifyRequest): string | null {
	const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
	return scheme?.toLowerCase() === 'bearer' && token !== undefined && token !== '' ? token : null;
}
