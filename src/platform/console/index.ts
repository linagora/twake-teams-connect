import type { FastifyInstance } from 'fastify';

import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import type { ConsoleConfig } from '../config.js';
import type { Directory } from '../directory/directory.js';
import { registerConsoleApi } from './api.js';
import { makeAuthenticator } from './authenticator.js';
import { loadConsolePages } from './pages.js';
import { CONSOLE_API_PREFIX, CONSOLE_PREFIX } from './paths.js';
import type { ConsolePlatform } from './platform.js';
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
	// What the console reads of the platform and changes in it: a route has its `ConsolePlatform`
	// alone.
	readonly platform: ConsolePlatform;
	// Twake Workplace's directory, which tells who administers each organization: null while the
	// platform has no credential for it.
	readonly workplaceDirectory: Directory | null;
}

// The console: its pages and its API under /console, for the people the SSO vouches for. It stops
// when it finds no built console to serve.
export async function makeConsoleRoutes(deps: ConsoleRoutesDeps): Promise<ConsoleRoutes> {
	const pages = await loadConsolePages(deps);
	const sso = makeSsoClient(deps.config);
	const revocations = makeRevocations(deps.database);
	const authenticate = makeAuthenticator({ sso, revocations });
	const { platform, workplaceDirectory } = deps;
	if (workplaceDirectory === null) {
		deps.logger.info('console without directory: only platform admins sign in');
	}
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
								revocations,
								platform,
								workplaceDirectory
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
