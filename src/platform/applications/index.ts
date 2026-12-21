import type { FastifyInstance } from 'fastify';

import type { ApplicationTokens } from '../config.js';
import type { ApiDeps } from '../console/context.js';
import { registerApplication } from './application.js';
import { makeDashboard } from './dashboard.js';
import { makeTwakePro } from './twake-pro.js';

export interface ApplicationsDeps extends ApiDeps {
	readonly tokens: ApplicationTokens;
}

// Serves, on the internal listener, each application whose token is set: the Twake dashboard under
// `/dashboard` and Twake Pro under `/twake-pro`. An application with no token has no prefix at all.
export function registerApplications(internal: FastifyInstance, deps: ApplicationsDeps): void {
	const served: string[] = [];
	if (deps.tokens.dashboardToken !== null) {
		registerApplication(internal, makeDashboard(deps.tokens.dashboardToken), deps);
		served.push('dashboard');
	}
	if (deps.tokens.twakeProToken !== null) {
		registerApplication(internal, makeTwakePro(deps.tokens.twakeProToken), deps);
		served.push('twake-pro');
		if (deps.workplaceDirectory === null) {
			deps.logger.warn('twake-pro is served without a directory: nobody gets in');
		}
	}
	deps.logger.info({ applications: served }, 'applications served');
}
