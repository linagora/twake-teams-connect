import type { ApplicationDefinition } from './application.js';
import { parseActor } from './actor.js';
import { registerOrganizationScope } from '../console/organization-routes.js';
import {
	registerDashboardListRoutes,
	registerDashboardOrganizationRoutes
} from './dashboard-routes.js';
import {
	registerDashboardOrganizationStatementRoutes,
	registerDashboardStatementRoutes
} from './statements-routes.js';
import { registerDashboardTraceRoutes } from './trace-routes.js';

// The Twake dashboard reads every organization, so that it has the role that sees them all, and
// creates and deletes the bridge of one. It names the person it acts for by their address, which a
// read does not need and a change cannot do without, since the person is who the trace names: the
// address is none when the call names nobody it can use, and the platform then refuses the change.
export function makeDashboard(token: string): ApplicationDefinition {
	return {
		application: 'dashboard',
		prefix: '/dashboard',
		token,
		identify: (request) => ({
			application: 'dashboard',
			address: parseActor(request.headers['x-actor']),
			subject: null,
			roles: ['platform-admin']
		}),
		registerRoutes: (api, context) => {
			registerDashboardStatementRoutes(api, context);
			registerDashboardListRoutes(api, context);
			registerDashboardTraceRoutes(api, context);
			registerOrganizationScope(api, context, (scope) => {
				registerDashboardOrganizationStatementRoutes(scope, context);
				registerDashboardOrganizationRoutes(scope, context);
			});
		}
	};
}
