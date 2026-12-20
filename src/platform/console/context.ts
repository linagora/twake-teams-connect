import type { FastifyReply, FastifyRequest } from 'fastify';

import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import type { Authenticate } from './authenticator.js';
import type { ConsolePerson, ConsoleRole } from './identity.js';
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
		role: ConsoleRole
	) => (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
}

// The person a route behind `requirePerson` answers to.
export function getPerson(request: FastifyRequest): ConsolePerson {
	if (request.person === null) throw new Error('The route does not require a person');
	return request.person;
}

// The access token of a request that carries one as a bearer token.
export function findBearerToken(request: FastifyRequest): string | null {
	const [scheme, token] = request.headers.authorization?.split(' ') ?? [];
	return scheme?.toLowerCase() === 'bearer' && token !== undefined && token !== '' ? token : null;
}
