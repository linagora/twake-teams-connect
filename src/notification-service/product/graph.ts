import { z } from 'zod';

import type { MicrosoftClient } from '../../config.js';
import type { Logger } from '../../infra/logger.js';
import { AUTHORITY_URL, fetchGraph, fetchTokenAnswer } from '../../product/graph/client.js';
import { checkAppToken, makeAppTokenSource, type AppToken } from './app-token.js';
import type { TeamsAppAdapter } from './port.js';
import { toActivityNotificationFailure, toAppTokenFailure } from './protocol.js';
import { makeSigningKeys } from './signing-keys.js';
import { verifyTeamsToken } from './teams-token.js';

// The client credentials flow asks for "the resource identifier ... suffixed with .default", for
// Microsoft Graph https://graph.microsoft.com/.default, and Microsoft answers with the token and
// expires_in, "the amount of time that an access token is valid (in seconds)", 3599 in its example
// (Microsoft identity platform and the OAuth 2.0 client credentials flow, updated 2026-12-05, read
// 2026-12-16). The token carries the application permissions the tenant admin granted the app, and
// comes without any as well: Graph, not the token endpoint, checks them.
const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';

const appTokenSchema = z
	.object({ access_token: z.string().min(1), expires_in: z.number().int().positive() })
	.transform((token): AppToken => ({
		accessToken: token.access_token,
		lifetimeMs: token.expires_in * 1_000
	}));

export interface TeamsAppGraphDeps {
	readonly client: MicrosoftClient;
	// The tenant that registers the Teams app's Microsoft Entra app.
	readonly appTenantId: string;
	readonly logger: Logger;
}

export function makeTeamsAppGraphAdapter(deps: TeamsAppGraphDeps): TeamsAppAdapter {
	const fetchAppToken = makeAppTokenSource(async (tenantId) => {
		const answer = await fetchTokenAnswer(
			deps,
			'fetchAppToken',
			tenantId,
			[GRAPH_DEFAULT_SCOPE],
			{ grant_type: 'client_credentials' },
			appTokenSchema
		);
		return answer.ok ? answer : toAppTokenFailure(answer.failure);
	});
	const keys = makeSigningKeys(AUTHORITY_URL, deps.logger);
	return {
		checkHealth: () => checkAppToken(fetchAppToken, deps.appTenantId),
		verifyTeamsToken: (token) => verifyTeamsToken(token, keys, deps.client.clientId),
		// Graph answered 204, without a body, to each activity notification of the tab prototype's run
		// of 2026-12-15 (docs/research/2026-12-15-teams-tab-prototype-run.md).
		sendActivityNotification: async (recipient, request) => {
			const token = await fetchAppToken(recipient.tenantId);
			if (!token.ok) return token;
			const path = `/users/${encodeURIComponent(recipient.teamsUserId)}/teamwork/sendActivityNotification`;
			const sent = await fetchGraph(
				deps,
				'sendActivityNotification',
				token.value,
				{ method: 'POST', path, body: request },
				z.null()
			);
			return sent.ok ? { ok: true, value: null } : toActivityNotificationFailure(sent.failure);
		}
	};
}
