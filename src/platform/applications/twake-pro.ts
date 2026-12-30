import {
	registerOrganizationAllowlistChangeRoutes,
	registerOrganizationAllowlistReadRoutes
} from '../console/organization-allowlist-routes.js';
import { registerOrganizationDirectoryRoutes } from '../console/organization-directory-routes.js';
import { registerOrganizationScope } from '../console/organization-routes.js';
import { registerOrganizationSummaryRoutes } from '../console/organization-overview-routes.js';
import {
	registerOrganizationTenantsChangeRoutes,
	registerOrganizationTenantsReadRoutes
} from '../console/organization-tenants-routes.js';
import { parseActor } from './actor.js';
import { registerTwakeProAgreementRoutes } from './agreement-routes.js';
import type { ApplicationDefinition } from './application.js';
import { registerTwakeProStatementRoutes } from './statements-routes.js';
import { registerTwakeProTraceRoutes } from './twake-pro-trace-routes.js';

// Twake Pro works on one organization at a time, for the person it names: the platform lets the call
// into the organizations that the directory lists the person as owner or admin of, and no other. The
// routes are the console's reads of an organization, with the organization's admins left out, its
// changes to the connection URLs, the tenants and the allowlist, made and traced in that person's
// name, the agreement that they accept in its name, and its trace, which names no one of LINAGORA. The
// creation and the deletion of a bridge are not Twake Pro's.
export function makeTwakePro(token: string): ApplicationDefinition {
	return {
		application: 'twake-pro',
		prefix: '/twake-pro',
		token,
		identify: (request) => {
			const address = parseActor(request.headers['x-actor']);
			return address === null
				? null
				: { application: 'twake-pro', address, subject: null, roles: [] };
		},
		registerRoutes: (api, context) => {
			registerOrganizationScope(api, context, (scope) => {
				registerTwakeProStatementRoutes(scope, context);
				registerOrganizationSummaryRoutes(scope, context);
				registerTwakeProAgreementRoutes(scope, context);
				registerOrganizationTenantsReadRoutes(scope, context);
				registerOrganizationTenantsChangeRoutes(scope, context);
				registerOrganizationAllowlistReadRoutes(scope, context);
				registerOrganizationAllowlistChangeRoutes(scope, context);
				registerOrganizationDirectoryRoutes(scope, context);
				registerTwakeProTraceRoutes(scope, context);
			});
		}
	};
}
