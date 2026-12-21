import type { FastifyInstance, FastifyRequest } from 'fastify';

import { isSameSecret } from '../../infra/crypto.js';
import type { Logger } from '../../infra/logger.js';
import { makeAccessFetcher } from '../console/access.js';
import { registerApiDefaults } from '../console/api-defaults.js';
import type { ApplicationCaller } from '../console/caller.js';
import {
	findBearerToken,
	makeRequireRole,
	type ApiContext,
	type RouteHook
} from '../console/context.js';
import { refuseRoutesOutsideOrganizationScope } from '../console/organization-scope.js';
import type { ConsolePlatform } from '../console/platform.js';
import type { Directory } from '../directory/directory.js';

// An application that reads the platform on its internal listener: its prefix, the token that opens
// it, how it names the person who acts, and the routes it may call, which are all of its prefix.
export interface ApplicationDefinition {
	readonly application: ApplicationCaller['application'];
	readonly prefix: string;
	readonly token: string;
	// Who a call comes from, or null when it names nobody it can use.
	readonly identify: (request: FastifyRequest) => ApplicationCaller | null;
	readonly registerRoutes: (api: FastifyInstance, context: ApiContext) => void;
}

export interface ApplicationDeps {
	readonly logger: Logger;
	readonly platform: ConsolePlatform;
	readonly workplaceDirectory: Directory | null;
}

// Registers an application's prefix as a scope of its own: the token is checked first, for every
// path under the prefix, those no route serves included, so that a caller without the token learns
// nothing of the routes that exist. A call that carries the token and names nobody it can use is
// refused next, and only then does a route answer. The scope holds the application's routes and no
// other, so that a route that is not there cannot be reached with its token.
export function registerApplication(
	internal: FastifyInstance,
	definition: ApplicationDefinition,
	deps: ApplicationDeps
): void {
	void internal.register(
		async (api) => {
			api.decorateRequest('caller', null);
			registerApiDefaults(api, deps.logger, definition.application);
			refuseRoutesOutsideOrganizationScope(api, deps.logger);
			api.addHook('onRequest', async (request, reply) => {
				const token = findBearerToken(request);
				if (token === null || !isSameSecret(token, definition.token)) {
					deps.logger.info(
						{ requestId: request.id, reason: 'token' },
						`${definition.application} call refused`
					);
					await reply.code(401).send({ error: 'unauthorized' });
					return;
				}
				const caller = definition.identify(request);
				if (caller === null) {
					deps.logger.info(
						{ requestId: request.id, reason: 'actor' },
						`${definition.application} call refused`
					);
					await reply.code(400).send({ error: 'actor required' });
					return;
				}
				request.caller = caller;
			});
			// The hook above has told who calls before any route runs, or has answered.
			const requireCaller: RouteHook = async (request) => {
				if (request.caller === null) throw new Error('The application did not tell who calls');
			};
			definition.registerRoutes(api, {
				logger: deps.logger,
				platform: deps.platform,
				workplaceDirectory: deps.workplaceDirectory,
				requireCaller,
				requireRole: makeRequireRole(requireCaller),
				fetchAccess: makeAccessFetcher(deps.workplaceDirectory)
			});
		},
		{ prefix: definition.prefix }
	);
}
