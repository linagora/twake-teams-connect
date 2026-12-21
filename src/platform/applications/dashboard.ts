import type { ApplicationDefinition } from './application.js';
import { registerOrganizationScope } from '../console/organization-routes.js';
import {
	registerDashboardListRoutes,
	registerDashboardOrganizationRoutes
} from './dashboard-routes.js';
import { registerDashboardTraceRoutes } from './trace-routes.js';

// The Twake dashboard reads every organization, so that it has the role that sees them all, and
// names nobody: its own people's roles are its own to check.
export function makeDashboard(token: string): ApplicationDefinition {
	return {
		application: 'dashboard',
		prefix: '/dashboard',
		token,
		identify: () => ({
			application: 'dashboard',
			address: null,
			subject: null,
			roles: ['platform-admin']
		}),
		registerRoutes: (api, context) => {
			registerDashboardListRoutes(api, context);
			registerDashboardTraceRoutes(api, context);
			registerOrganizationScope(api, context, (scope) => {
				registerDashboardOrganizationRoutes(scope, context);
			});
		}
	};
}
