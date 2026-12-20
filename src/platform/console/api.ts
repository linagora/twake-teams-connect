import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { hashToken } from '../../infra/crypto.js';
import { reportError } from '../../infra/errors.js';
import { makeAccessFetcher } from './access.js';
import {
	findBearerToken,
	getPerson,
	type ConsoleApiContext,
	type ConsoleApiDeps
} from './context.js';
import { computeRoles, type Identity, type PlatformAdminRole } from './identity.js';
import { registerOrganizationRoutes } from './organization-routes.js';
import { refuseRoutesOutsideOrganizationScope } from './organization-scope.js';
import { registerOrganizationsRoutes } from './organizations-routes.js';
import { registerSessionRoutes } from './session-routes.js';
import { registerTraceRoutes } from './trace-routes.js';

// The console's API, which takes the access tokens the SSO vouches for and no other credential. It
// answers no cross-origin request: the console is served from the same origin. The routes of the
// console's sections: each section adds its own `register...` call below, with its routes in a file
// of their own next to this one, and checks the person's roles in them. The routes that name an
// organization are the organization scope's, under /organizations/{id}: they join there, where the
// person's access to the organization is checked for them.
export function registerConsoleApi(api: FastifyInstance, deps: ConsoleApiDeps): void {
	api.decorateRequest('person', null);
	// The SSO posts its back-channel logouts as a form.
	api.addContentTypeParser<string>(
		'application/x-www-form-urlencoded',
		{ parseAs: 'string' },
		(_request, body, done) => {
			done(null, Object.fromEntries(new URLSearchParams(body)));
		}
	);
	// Nothing the API answers is kept, and nothing of it is framed or run.
	api.addHook('onSend', async (_request, reply) => {
		void reply.headers({
			'cache-control': 'no-store',
			'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
			'x-content-type-options': 'nosniff'
		});
	});
	// A body Fastify cannot read is a bad request; any other failure reports itself, and its answer
	// names no message.
	api.setErrorHandler(async (error: FastifyError, request, reply) => {
		if ((error.statusCode ?? 500) < 500) {
			return reply.code(error.statusCode ?? 400).send({ error: 'bad request' });
		}
		reportError(deps.logger, error, { requestId: request.id }, 'console request failed');
		return reply.code(500).send({ error: 'failed' });
	});
	api.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not found' }));
	refuseRoutesOutsideOrganizationScope(api, deps.logger);

	const requirePerson = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
		const token = findBearerToken(request);
		if (token === null) return sendUnauthorized(reply, null);
		let identity: Identity | null;
		try {
			identity = await deps.authenticate(token);
		} catch (error: unknown) {
			reportError(deps.logger, error, { requestId: request.id }, 'console token check failed');
			return reply.code(503).send({ error: 'unavailable' });
		}
		if (identity === null) {
			deps.logger.info({ requestId: request.id }, 'console access token refused');
			return sendUnauthorized(reply, 'invalid_token');
		}
		request.person = {
			...identity,
			roles: computeRoles(identity, deps.config.platformAdmins),
			tokenHash: hashToken(token)
		};
		return undefined;
	};
	const requireRole =
		(role: PlatformAdminRole) =>
		async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
			await requirePerson(request, reply);
			if (reply.sent) return;
			if (!getPerson(request).roles.includes(role)) {
				await reply.code(403).send({ error: 'forbidden' });
			}
		};
	const context: ConsoleApiContext = {
		...deps,
		requirePerson,
		requireRole,
		fetchAccess: makeAccessFetcher(deps.workplaceDirectory)
	};

	registerSessionRoutes(api, context);
	registerOrganizationsRoutes(api, context);
	registerOrganizationRoutes(api, context);
	registerTraceRoutes(api, context);
}

async function sendUnauthorized(reply: FastifyReply, error: 'invalid_token' | null): Promise<void> {
	await reply
		.code(401)
		.header('www-authenticate', error === null ? 'Bearer' : `Bearer error="${error}"`)
		.send({ error: 'unauthorized' });
}
