import type { FastifyError, FastifyInstance } from 'fastify';
import type { Counter } from 'prom-client';
import { z } from 'zod';

import { hashToken, makeRandomToken } from '../../../infra/crypto.js';
import type { DatabaseHandle } from '../../../infra/db.js';
import { reportError } from '../../../infra/errors.js';
import type { Logger } from '../../../infra/logger.js';
import { fetchOpenIdTokenOwner } from '../../homeserver/openid.js';
import type { TeamsAppAdapter, TeamsTokenCheck } from '../../product/port.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { pairings } from './schema.js';

// The app id of the notification service's pushers (spec #188).
const PUSHER_APP_ID = 'com.linagora.twake_teams_connect.activity';

// A Microsoft token holds a few kilobytes at most, an OpenID token a few dozen characters.
const BODY_LIMIT_BYTES = 16 * 1_024;
// How long a browser may keep the answer to its preflight.
const PREFLIGHT_MAX_AGE_SECONDS = 600;

const pairingRequest = z.object({
	teams_token: z.string().min(1),
	openid_token: z.string().min(1)
});

type PairingOutcome =
	'made' | 'teams_token_refused' | 'openid_token_refused' | 'bad_request' | 'failed';

// What came of a request to pair, with what its log line names. A Teams token refused for its tenant
// alone names it: that tenant is Microsoft's word, and the bridge admin may have to add it.
type PairingResult =
	| {
			readonly outcome: 'made';
			readonly pairingId: string;
			readonly tenantId: string;
			readonly pushkey: string;
	  }
	| {
			readonly outcome: 'teams_token_refused';
			readonly check: TeamsTokenCheck;
			readonly tenantId: string | null;
	  }
	| { readonly outcome: 'openid_token_refused' }
	| { readonly outcome: 'bad_request' }
	| {
			readonly outcome: 'failed';
			readonly reason: 'microsoft' | 'homeserver';
			readonly status: number | null;
	  };

// A refusal says nothing but its status: the logs and the metrics tell the bridge admin which token
// failed, and why.
const STATUSES: Readonly<Record<PairingOutcome, number>> = {
	made: 201,
	teams_token_refused: 401,
	openid_token_refused: 401,
	bad_request: 400,
	failed: 503
};

export interface PairingRouteDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly registry: TenantRegistry;
	// The Twake Chat web client's origin, the only one the route answers.
	readonly twakeChatOrigin: string;
	readonly pushGatewayUrl: string;
	readonly pairingOutcomes: Counter<'outcome'>;
	readonly logger: Logger;
}

// The pairing route, the service's only public one: the tab brings a Teams single sign-on token
// and an OpenID token of its session's homeserver, and gets the pusher to set on its session, whose
// pushkey is the pairing's only proof in a push (spec #188, "Pairing").
export function registerPairingRoute(app: FastifyInstance, deps: PairingRouteDeps): void {
	// A scope of its own keeps its origin check and its error handler off the probes. Fastify loads
	// it when the server starts listening.
	void app.register(async (scope) => {
		scope.addHook('onRequest', async (request, reply) => {
			if (request.headers.origin !== deps.twakeChatOrigin) {
				if (request.method === 'POST') countAndLog(deps, request.id, { outcome: 'bad_request' });
				return reply.code(403).send();
			}
			reply.header('access-control-allow-origin', deps.twakeChatOrigin).header('vary', 'origin');
			return undefined;
		});
		// A body Fastify cannot read, too long, not JSON or of another type, is no request to pair.
		scope.setErrorHandler(async (error: FastifyError, request, reply) => {
			if ((error.statusCode ?? 500) >= 500) {
				reportError(deps.logger, error, { requestId: request.id }, 'pairing failed');
				deps.pairingOutcomes.inc({ outcome: 'failed' });
				return reply.code(STATUSES.failed).send();
			}
			countAndLog(deps, request.id, { outcome: 'bad_request' });
			return reply.code(STATUSES.bad_request).send();
		});
		scope.options('/pairings', async (_request, reply) =>
			reply
				.code(204)
				.header('access-control-allow-methods', 'POST')
				.header('access-control-allow-headers', 'content-type')
				.header('access-control-max-age', String(PREFLIGHT_MAX_AGE_SECONDS))
				.send()
		);
		scope.post('/pairings', { bodyLimit: BODY_LIMIT_BYTES }, async (request, reply) => {
			const result = await pair(request.body, deps);
			countAndLog(deps, request.id, result);
			if (result.outcome !== 'made') return reply.code(STATUSES[result.outcome]).send();
			return reply.code(STATUSES.made).send({
				app_id: PUSHER_APP_ID,
				pushkey: result.pushkey,
				data: { url: deps.pushGatewayUrl }
			});
		});
	});
}

// The Teams token is checked first: it costs no call to a homeserver, and its tenant tells which one
// vouches for the OpenID token. The pairing is stored only while the registry holds the tenant.
async function pair(body: unknown, deps: PairingRouteDeps): Promise<PairingResult> {
	const parsed = pairingRequest.safeParse(body);
	if (!parsed.success) return { outcome: 'bad_request' };
	const teamsVerdict = await deps.adapter.verifyTeamsToken(parsed.data.teams_token);
	if (!teamsVerdict.ok) {
		return teamsVerdict.failure === 'REFUSED'
			? { outcome: 'teams_token_refused', check: teamsVerdict.check, tenantId: null }
			: { outcome: 'failed', reason: 'microsoft', status: null };
	}
	const { tenantId, teamsUserId } = teamsVerdict.teamsUser;
	const tenant = await deps.registry.findTenant(tenantId);
	if (tenant === null) return { outcome: 'teams_token_refused', check: 'issuer', tenantId };
	const openIdVerdict = await fetchOpenIdTokenOwner(tenant.homeserver, parsed.data.openid_token);
	if (!openIdVerdict.ok) {
		return openIdVerdict.failure === 'REFUSED'
			? { outcome: 'openid_token_refused' }
			: { outcome: 'failed', reason: 'homeserver', status: openIdVerdict.status };
	}
	const { matrixUserId } = openIdVerdict;
	const pushkey = makeRandomToken();
	return deps.database.db.transaction(async (tx): Promise<PairingResult> => {
		if (!(await deps.registry.holdTenant(tx, tenantId))) {
			return { outcome: 'teams_token_refused', check: 'issuer', tenantId };
		}
		const [made] = await tx
			.insert(pairings)
			.values({ matrixUserId, tenantId, teamsUserId, pushkeyHash: hashToken(pushkey) })
			.returning({ id: pairings.id });
		if (made === undefined) throw new Error('The pairing was not stored');
		return { outcome: 'made', pairingId: made.id, tenantId, pushkey };
	});
}

// A log line names the request, the pairing and the home tenant by their ids, never the pairing's
// Matrix user, Teams user, tokens or pushkey.
function countAndLog(deps: PairingRouteDeps, requestId: string, result: PairingResult): void {
	deps.pairingOutcomes.inc({ outcome: result.outcome });
	switch (result.outcome) {
		case 'made':
			deps.logger.info(
				{ requestId, pairingId: result.pairingId, tenantId: result.tenantId },
				'pairing made'
			);
			return;
		case 'teams_token_refused': {
			const { check, tenantId } = result;
			const tenant = tenantId === null ? {} : { tenantId };
			deps.logger.info({ requestId, reason: 'teams_token', check, ...tenant }, 'pairing refused');
			return;
		}
		case 'openid_token_refused':
			deps.logger.info({ requestId, reason: 'openid_token' }, 'pairing refused');
			return;
		case 'bad_request':
			deps.logger.info({ requestId, reason: 'request' }, 'pairing refused');
			return;
		case 'failed':
			deps.logger.warn(
				{ requestId, reason: result.reason, status: result.status },
				'pairing failed'
			);
			return;
	}
}
