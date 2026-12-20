import type { FastifyInstance } from 'fastify';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import { registerConsoleApi } from './api.js';
import { makeAuthenticator } from './authenticator.js';
import { loadConsolePages } from './pages.js';
import { CONSOLE_API_PREFIX, CONSOLE_PREFIX } from './paths.js';
import { makeRevocations } from './revocations.js';
import { makeSsoClient } from './sso.js';

export interface ConsoleRoutes {
	register(app: FastifyInstance): void;
}

export interface ConsoleRoutesDeps {
	readonly config: ConsoleConfig;
	// Where browsers reach the platform, PLATFORM_PUBLIC_URL.
	readonly publicUrl: string;
	readonly database: DatabaseHandle;
	readonly logger: Logger;
}

// The console: its pages and its API under /console, for the people the SSO vouches for. It stops
// when it finds no built console to serve.
export async function makeConsoleRoutes(deps: ConsoleRoutesDeps): Promise<ConsoleRoutes> {
	const pages = await loadConsolePages(deps);
	const sso = makeSsoClient(deps.config);
	const revocations = makeRevocations(deps.database);
	const authenticate = makeAuthenticator({ sso, revocations });
	return {
		register: (app) => {
			void app.register(
				async (scope) => {
					pages.register(scope);
					void scope.register(
						async (api) => {
							registerConsoleApi(api, {
								config: deps.config,
								logger: deps.logger,
								sso,
								authenticate,
								revocations
							});
						},
						{ prefix: CONSOLE_API_PREFIX }
					);
				},
				{ prefix: CONSOLE_PREFIX }
			);
		}
	};
}
