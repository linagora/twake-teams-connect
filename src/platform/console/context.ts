import type { FastifyReply, FastifyRequest } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import type { Directory } from '../directory/directory.js';
import type { ConsoleAccess, FetchAccess } from './access.js';
import type { Authenticate } from './authenticator.js';
import type { ConsolePerson, PlatformAdminRole } from './identity.js';
import type { ConsolePlatform } from './platform.js';
import type { Revocations } from './revocations.js';
import type { SsoClient } from './sso.js';

declare module 'fastify' {
	interface FastifyRequest {
		person: ConsolePerson | null;
	}
}

export interface ConsoleApiDeps {
	readonly config: ConsoleConfig;
	readonly sso: SsoClient;
	readonly authenticate: Authenticate;
	readonly revocations: Revocations;
	// Twake Workplace's directory, which tells who administers each organization: null while the
	// platform has no credential for it.
	readonly workplaceDirectory: Directory | null;
	readonly logger: Logger;
	// What a route reads of the platform and changes in it, and nothing else of the platform's.
	readonly platform: ConsolePlatform;
}

// What a section's routes are given: the console's dependencies, and the hooks that sign a person in.
export interface ConsoleApiContext extends ConsoleApiDeps {
	// A route's hook: the person the access token stands for is in `request.person`, and a request
	// without one gets 401, or 503 while the SSO does not answer.
	readonly requirePerson: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	// The same, and a person without the role gets 403.
	readonly requireRole: (
		role: PlatformAdminRole
	) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
	// The person's roles and the organizations they administer, which depend on the directory for
	// an organization admin: it throws when the directory does not answer. A route that names an
	// organization does not call it: it goes behind the organization's scope (organization-routes.ts).
	readonly fetchAccess: FetchAccess;
}

// The person a route behind `requirePerson` answers to.
export function getPerson(request: FastifyRequest): ConsolePerson {
	if (request.person === null) throw new Error('The route does not require a person');
	return request.person;
}

// The access of the person a route behind `requirePerson` answers to, or null once the route has
// answered 503 because the directory does not: the person is no more refused than let in.
export async function requireAccess(
	context: ConsoleApiContext,
	request: FastifyRequest,
	reply: FastifyReply
): Promise<ConsoleAccess | null> {
	try {
		return await context.fetchAccess(getPerson(request));
	} catch (error: unknown) {
		reportError(context.logger, error, { requestId: request.id }, 'console directory failed');
		await reply.code(503).send({ error: 'unavailable' });
		return null;
	}
}

// The access token of a request that carries one as a bearer token.
export function findBearerToken(request: FastifyRequest): string | null {
	const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
	return scheme?.toLowerCase() === 'bearer' && token !== undefined && token !== '' ? token : null;
}
