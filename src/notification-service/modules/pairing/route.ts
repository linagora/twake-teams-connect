import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { Counter } from 'prom-client';
import { z } from 'zod';

import { hashToken, makeRandomToken } from '../../../infra/crypto.js';
import type { DatabaseHandle } from '../../../infra/db.js';
import { reportError } from '../../../infra/errors.js';
import type { Logger } from '../../../infra/logger.js';
import { registerClientRoutes, type ClientRoute } from '../../client-routes.js';
import { fetchOpenIdTokenOwner } from '../../homeserver/openid.js';
import type { TeamsAppAdapter, TeamsTokenCheck } from '../../product/port.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { countAndLogEnds, endPairings, eraseOldestPairings, type EndedPairing } from './end.js';
import { pairings } from './schema.js';

// The app id of the notification service's pushers (spec #188).
const PUSHER_APP_ID = 'com.linagora.twake_teams_connect.activity';

const pairingRequest = z.object({
	teams_token: z.string().min(1),
	openid_token: z.string().min(1)
});
const pairingEndRequest = z.object({ pushkey: z.string().min(1) });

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
			// The oldest pairings of the same Teams user, which the new one took the place of.
			readonly ended: readonly EndedPairing[];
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

export interface PairingRoutesDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly registry: TenantRegistry;
	// The Twake Chat web client's origin, the only one the routes answer.
	readonly twakeChatOrigin: string;
	readonly pushGatewayUrl: string;
	readonly pairingOutcomes: Counter<'outcome'>;
	readonly pairingEnds: Counter<'cause'>;
	readonly logger: Logger;
}

// What the tab asks for its session: to pair, and to end the pairing.
export function registerPairingRoutes(app: FastifyInstance, deps: PairingRoutesDeps): void {
	registerClientRoutes(app, {
		path: '/pairings',
		twakeChatOrigin: deps.twakeChatOrigin,
		routes: [makePairingRoute(deps), makePairingEndRoute(deps)]
	});
}

// The tab brings a Teams single sign-on token and an OpenID token of its session's homeserver, and
// gets the pusher to set on its session, whose pushkey is the pairing's only proof in a push (spec
// #188, "Pairing").
function makePairingRoute(deps: PairingRoutesDeps): ClientRoute {
	return {
		method: 'POST',
		handle: async (request, reply) => {
			const result = await pair(request.body, deps);
			countAndLog(deps, request.id, result);
			if (result.outcome !== 'made') return reply.code(STATUSES[result.outcome]).send();
			countAndLogEnds(deps, result.ended, 'too_many');
			return reply.code(STATUSES.made).send({
				app_id: PUSHER_APP_ID,
				pushkey: result.pushkey,
				data: { url: deps.pushGatewayUrl }
			});
		},
		onRefused: (requestId) => {
			countAndLog(deps, requestId, { outcome: 'bad_request' });
		},
		onFailed: (requestId, error) => {
			reportError(deps.logger, error, { requestId }, 'pairing failed');
			deps.pairingOutcomes.inc({ outcome: 'failed' });
		}
	};
}

// The tab brings the pushkey of its session's pairing as the Teams colleague signs out, which is
// proof enough (spec #495, "The end of a pairing"). The answer never tells whether the pushkey had a
// pairing, which may have ended before.
function makePairingEndRoute(deps: PairingRoutesDeps): ClientRoute {
	const logRefusal = (requestId: string): void => {
		deps.logger.info({ requestId }, 'pairing end refused');
	};
	return {
		method: 'DELETE',
		handle: async (request, reply) => {
			const parsed = pairingEndRequest.safeParse(request.body);
			if (!parsed.success) {
				logRefusal(request.id);
				return reply.code(400).send();
			}
			const isOfPushkey = eq(pairings.pushkeyHash, hashToken(parsed.data.pushkey));
			const ended = await endPairings(deps, isOfPushkey, 'signed_out');
			if (ended === 0) deps.logger.info({ requestId: request.id }, 'no pairing to end');
			return reply.code(204).send();
		},
		onRefused: logRefusal,
		onFailed: (requestId, error) => {
			reportError(deps.logger, error, { requestId }, 'pairing end failed');
		}
	};
}

// The Teams token is checked first: it costs no call to a homeserver, and its tenant tells which one
// vouches for the OpenID token. The pairing is stored only while the registry holds the tenant.
async function pair(body: unknown, deps: PairingRoutesDeps): Promise<PairingResult> {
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
		const ended = await eraseOldestPairings(tx, deps.registry, { tenantId, teamsUserId });
		return { outcome: 'made', pairingId: made.id, tenantId, pushkey, ended };
	});
}

// A log line names the request, the pairing and the home tenant by their ids, never the pairing's
// Matrix user, Teams user, tokens or pushkey.
function countAndLog(deps: PairingRoutesDeps, requestId: string, result: PairingResult): void {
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
