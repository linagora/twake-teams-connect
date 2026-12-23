import { z } from 'zod';

import { SIGN_IN_SCOPES } from '../../../src/product/port.js';
import { fetchServicePrincipalOf } from './accounts.js';
import { defineCommand, type Command } from './command.js';
import { opaqueId, recordCall, requireApp, sessionName } from './steps.js';

// Microsoft Graph's own app, whose service principal a grant of Graph's delegated permissions names
// as its resource (Create oAuth2PermissionGrant, updated 2025-07-23, read 2026-12-23).
const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';

const grantSchema = z.object({ id: opaqueId });

export const grantCommands: readonly Command[] = [
	defineCommand({
		name: 'grant',
		help:
			"Grants the LINAGORA app the permissions of the bridge's sign-in for every account of the session's tenant, " +
			"as the tenant admin's consent does: finds the app's service principal and Graph's, then creates the grant. " +
			'Arguments: session.',
		args: z.strictObject({ session: sessionName }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const { clientId } = requireApp(context, 'bridge').client;
			const app = await fetchServicePrincipalOf(context, session, clientId);
			recordCall(context, 'grant', 'find-app', session, app.call, {
				...(app.service === null ? {} : { ids: { servicePrincipalId: app.service.id } }),
				facts: { app: 'bridge', found: app.service !== null }
			});
			if (app.service === null) return;
			const graph = await fetchServicePrincipalOf(context, session, GRAPH_APP_ID);
			recordCall(context, 'grant', 'find-graph', session, graph.call, {
				...(graph.service === null ? {} : { ids: { resourceId: graph.service.id } }),
				facts: { found: graph.service !== null }
			});
			if (graph.service === null) return;
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: '/oauth2PermissionGrants',
					body: {
						clientId: app.service.id,
						consentType: 'AllPrincipals',
						resourceId: graph.service.id,
						scope: SIGN_IN_SCOPES.join(' ')
					}
				},
				grantSchema
			);
			const grantId = call.result.ok ? call.result.value.id : null;
			recordCall(context, 'grant', 'grant', session, call, {
				ids: {
					servicePrincipalId: app.service.id,
					resourceId: graph.service.id,
					...(grantId === null ? {} : { grantId })
				},
				facts: { app: 'bridge', consentType: 'AllPrincipals', scopes: [...SIGN_IN_SCOPES] },
				...(grantId === null ? {} : { created: [{ kind: 'grant', id: grantId }] })
			});
		}
	})
];
