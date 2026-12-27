import type { FastifyInstance } from 'fastify';
import type { Counter } from 'prom-client';
import { z } from 'zod';

import type { DatabaseHandle } from '../../../infra/db.js';
import { reportError } from '../../../infra/errors.js';
import type { Logger } from '../../../infra/logger.js';
import { registerClientRoutes, type ClientRoutesOptions } from '../../client-routes.js';
import type { Homeserver } from '../../config.js';
import type { TeamsAppAdapter, TeamsTokenCheck } from '../../product/port.js';
import type { TenantRegistry } from '../tenant-registry/registry.js';
import { findTenantOfCode, makeSignInCode } from './codes.js';

const PATH = '/homeserver';

// A Microsoft token holds a few kilobytes at most, a sign-in code a few dozen characters.
const BODY_LIMIT_BYTES = 16 * 1_024;

const lookupRequest = z.union([
	z.object({ teams_token: z.string().min(1) }),
	z.object({ sign_in_code: z.string().min(1) })
]);

// What came of a request for a homeserver, with what its log line names: the home tenant is
// Microsoft's word, and the bridge admin may have to add it to the tenant registry.
type LookupResult =
	| {
			readonly outcome: 'named';
			readonly tenantId: string;
			readonly homeserver: Homeserver;
			readonly signInCode: string;
	  }
	| {
			readonly outcome: 'named_by_code';
			readonly tenantId: string;
			readonly homeserver: Homeserver;
	  }
	| { readonly outcome: 'tenant_not_served'; readonly tenantId: string }
	| { readonly outcome: 'teams_token_refused'; readonly check: TeamsTokenCheck }
	| { readonly outcome: 'code_refused' }
	| { readonly outcome: 'bad_request' }
	| { readonly outcome: 'failed' };

const STATUSES: Readonly<Record<LookupResult['outcome'], number>> = {
	named: 200,
	named_by_code: 200,
	tenant_not_served: 404,
	teams_token_refused: 401,
	code_refused: 401,
	bad_request: 400,
	failed: 503
};

export interface HomeserverLookupRouteDeps {
	readonly database: DatabaseHandle;
	readonly adapter: TeamsAppAdapter;
	readonly registry: TenantRegistry;
	readonly twakeChatOrigin: string;
	readonly lookupOutcomes: Counter<'outcome'>;
	readonly logger: Logger;
}

// The route that tells the Twake Chat tab where a Teams colleague signs in, for a tab that several
// organizations share. The tab brings their Teams single sign-on token, and gets their homeserver
// with a sign-in code. Any page could open the window in which they sign in: that window brings the
// code, never a homeserver, so that it goes to none that the service did not name.
export function registerHomeserverLookupRoute(
	app: FastifyInstance,
	deps: HomeserverLookupRouteDeps
): void {
	const options: ClientRoutesOptions = {
		path: PATH,
		methods: ['POST'],
		twakeChatOrigin: deps.twakeChatOrigin,
		onRefused: (requestId) => {
			countAndLog(deps, requestId, { outcome: 'bad_request' });
		},
		onFailed: (requestId, error) => {
			reportError(deps.logger, error, { requestId }, 'homeserver lookup failed');
			deps.lookupOutcomes.inc({ outcome: 'failed' });
		}
	};
	registerClientRoutes(app, options, (scope) => {
		scope.post(PATH, { bodyLimit: BODY_LIMIT_BYTES }, async (request, reply) => {
			const result = await lookUp(request.body, deps);
			countAndLog(deps, request.id, result);
			return reply.code(STATUSES[result.outcome]).send(makeAnswer(result));
		});
	});
}

// The one refusal that says more than its status: the tab then tells the Teams colleague that their
// organization has no Twake Chat in Teams, rather than that something failed.
function makeAnswer(result: LookupResult): Readonly<Record<string, string>> | undefined {
	switch (result.outcome) {
		case 'named': {
			const { homeserver, signInCode } = result;
			return { ...makeHomeserverFields(homeserver), sign_in_code: signInCode };
		}
		case 'named_by_code':
			return makeHomeserverFields(result.homeserver);
		case 'tenant_not_served':
			return { error: 'tenant_not_served' };
		default:
			return undefined;
	}
}

function makeHomeserverFields({ url, name }: Homeserver): {
	readonly base_url: string;
	readonly server_name: string;
} {
	return { base_url: url, server_name: name };
}

async function lookUp(body: unknown, deps: HomeserverLookupRouteDeps): Promise<LookupResult> {
	const parsed = lookupRequest.safeParse(body);
	if (!parsed.success) return { outcome: 'bad_request' };
	return 'teams_token' in parsed.data
		? lookUpByTeamsToken(parsed.data.teams_token, deps)
		: lookUpByCode(parsed.data.sign_in_code, deps);
}

async function lookUpByTeamsToken(
	teamsToken: string,
	{ adapter, registry, database }: HomeserverLookupRouteDeps
): Promise<LookupResult> {
	const verdict = await adapter.verifyTeamsToken(teamsToken);
	if (!verdict.ok) {
		return verdict.failure === 'REFUSED'
			? { outcome: 'teams_token_refused', check: verdict.check }
			: { outcome: 'failed' };
	}
	const { tenantId } = verdict.teamsUser;
	const tenant = await registry.findTenant(tenantId);
	const signInCode = tenant === null ? null : await makeSignInCode(database, registry, tenantId);
	if (tenant === null || signInCode === null) return { outcome: 'tenant_not_served', tenantId };
	return { outcome: 'named', tenantId, homeserver: tenant.homeserver, signInCode };
}

async function lookUpByCode(
	code: string,
	{ registry, database }: HomeserverLookupRouteDeps
): Promise<LookupResult> {
	const tenantId = await findTenantOfCode(database, code);
	const tenant = tenantId === null ? null : await registry.findTenant(tenantId);
	return tenant === null
		? { outcome: 'code_refused' }
		: { outcome: 'named_by_code', tenantId: tenant.id, homeserver: tenant.homeserver };
}

// A log line names the request and the home tenant by their ids, never the token, the code or the
// Teams user.
function countAndLog(
	{ lookupOutcomes, logger }: HomeserverLookupRouteDeps,
	requestId: string,
	result: LookupResult
): void {
	lookupOutcomes.inc({ outcome: result.outcome });
	switch (result.outcome) {
		case 'named':
		case 'named_by_code': {
			const by = result.outcome === 'named' ? 'teams_token' : 'sign_in_code';
			logger.info({ requestId, tenantId: result.tenantId, by }, 'homeserver named');
			return;
		}
		case 'tenant_not_served':
			logger.info({ requestId, tenantId: result.tenantId }, 'tenant not served');
			return;
		case 'teams_token_refused':
			logger.info(
				{ requestId, reason: 'teams_token', check: result.check },
				'homeserver lookup refused'
			);
			return;
		case 'code_refused':
			logger.info({ requestId, reason: 'sign_in_code' }, 'homeserver lookup refused');
			return;
		case 'bad_request':
			logger.info({ requestId, reason: 'request' }, 'homeserver lookup refused');
			return;
		case 'failed':
			logger.warn({ requestId, reason: 'microsoft' }, 'homeserver lookup failed');
			return;
	}
}
