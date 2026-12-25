import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { readQuery } from './html.js';
import type { SetupCall, SimulatedMicrosoft, SimulatedUser } from './microsoft.js';

// What a tenant setup asks of Graph in its tenant admin's session: the tenant's enterprise
// applications and their delegated permission grants, each as Microsoft documents it, with the
// permission it asks for. The pages are cited with their dates and the day they were read: Create
// servicePrincipal (updated 2026-03-14), Delete servicePrincipal (2026-03-14), List a service
// principal's oauth2PermissionGrants (2025-07-23), Create oAuth2PermissionGrant and Update
// oAuth2PermissionGrant (2025-07-23), all read on 2026-12-24. The lookup of an enterprise application
// by its client id is the call that the run of 2026-12-22 to 24 made (test/runs/tenant-setup/accounts.ts).

// Graph's wording of a refusal of a token that lacks the permission.
const FORBIDDEN = {
	code: 'Authorization_RequestDenied',
	message: 'Insufficient privileges to complete the operation.'
} as const;

const READ_APPLICATIONS = [
	'Application.Read.All',
	'Application.ReadWrite.All',
	'Directory.Read.All'
];
const WRITE_APPLICATIONS = ['Application.ReadWrite.All'];
// The grants of an application are read with Directory.Read.All, "least privileged", or with the
// permission that grants them: the run of 2026-12-23 read them with Application.Read.All too
// (docs/research/2026-12-23-tenant-setup-run.md, section 8.2).
const READ_GRANTS = [...READ_APPLICATIONS, 'DelegatedPermissionGrant.ReadWrite.All'];
const WRITE_GRANTS = ['DelegatedPermissionGrant.ReadWrite.All'];

// Graph gives a collection in pages, each linking the next with `@odata.nextLink`. The simulator's
// page of grants is short, so that a test meets more than one.
const GRANTS_PAGE_SIZE = 10;

const newApplication = z.object({ appId: z.guid().transform((id) => id.toLowerCase()) });
const newGrant = z.object({
	clientId: z.guid(),
	consentType: z.enum(['AllPrincipals', 'Principal']),
	principalId: z.guid().nullish(),
	resourceId: z.guid(),
	scope: z.string().min(1)
});
const grantChange = z.object({ scope: z.string().min(1) });
const individualGrants = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	count: z.number().int().min(1).max(100)
});
const APP_ID_FILTER = /^appId eq '([0-9a-fA-F-]{36})'$/;

interface Session {
	readonly user: SimulatedUser;
	readonly scopes: readonly string[];
}

function sendGraphError(
	reply: FastifyReply,
	status: number,
	code: string,
	message: string
): FastifyReply {
	const requestId = randomUUID();
	return reply
		.code(status)
		.header('request-id', requestId)
		.send({
			error: {
				code,
				message,
				innerError: { 'request-id': requestId, date: new Date().toISOString() }
			}
		});
}

// A call that a test had Microsoft refuse, once: a 403, a 400 or a 404 as Graph answers a call about
// an object that it does not see yet, or a failure of Microsoft's.
function sendScriptedFault(reply: FastifyReply, status: number): FastifyReply {
	switch (status) {
		case 403:
			return sendGraphError(reply, 403, FORBIDDEN.code, FORBIDDEN.message);
		case 400:
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid object identifier.');
		case 404:
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		default:
			return sendGraphError(reply, status, 'serviceNotAvailable', 'The service is not available.');
	}
}

export function registerTenantSetupRoutes(
	app: FastifyInstance,
	microsoft: SimulatedMicrosoft
): void {
	const { directory } = microsoft;

	// The tenant admin's session behind the call, or the answer that refuses it: Graph refuses a
	// token it never issued with 401, and a call that the token's permissions do not allow with 403,
	// as a test may have it refuse a call that they allow. Only an account that administers its tenant
	// gets a token of the onboarding app, so that no call checks the account's role again.
	const authorize = (
		request: FastifyRequest,
		reply: FastifyReply,
		allowedBy: readonly string[],
		call: SetupCall
	): Session | FastifyReply => {
		const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
		const access = token === undefined ? null : microsoft.findOnboardingAccess(token);
		if (access === null) {
			return sendGraphError(
				reply,
				401,
				'InvalidAuthenticationToken',
				'Access token validation failure.'
			);
		}
		if (!access.scopes.some((scope) => allowedBy.includes(scope))) {
			return sendGraphError(reply, 403, FORBIDDEN.code, FORBIDDEN.message);
		}
		const fault = microsoft.takeSetupFault(call);
		return fault === null ? access : sendScriptedFault(reply, fault);
	};
	const isReply = (authorized: Session | FastifyReply): authorized is FastifyReply =>
		!('user' in authorized && 'scopes' in authorized);

	app.get('/v1.0/servicePrincipals', async (request, reply) => {
		const authorized = authorize(request, reply, READ_APPLICATIONS, 'findApplication');
		if (isReply(authorized)) return authorized;
		const filter = readQuery(request.url).get('$filter');
		const appId = filter === null ? null : (APP_ID_FILTER.exec(filter)?.[1]?.toLowerCase() ?? null);
		if (filter !== null && appId === null) {
			return sendGraphError(reply, 400, 'Request_UnsupportedQuery', 'The filter is not supported.');
		}
		const held = directory.listApplications(authorized.user.tenantId);
		return {
			'@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#servicePrincipals',
			value: held.filter((application) => appId === null || application.appId === appId)
		};
	});

	app.post('/v1.0/servicePrincipals', async (request, reply) => {
		const authorized = authorize(request, reply, WRITE_APPLICATIONS, 'addApplication');
		if (isReply(authorized)) return authorized;
		const parsed = newApplication.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid value for the appId.');
		}
		const added = directory.addApplication(authorized.user.tenantId, parsed.data.appId);
		if (added === 'unknown app') {
			return sendGraphError(
				reply,
				400,
				'Request_BadRequest',
				'The appId does not reference a valid application object.'
			);
		}
		if (added === 'exists') {
			return sendGraphError(
				reply,
				400,
				'Request_MultipleObjectsWithSameKeyValue',
				'A conflicting object with one or more of the specified property values is present in the directory.'
			);
		}
		return reply.code(201).header('request-id', randomUUID()).send(added);
	});

	// Deleting an enterprise application takes its grants with it, and a session's token goes on
	// working after the deletion of its own app's (runs of 2026-12-22 to 24).
	app.delete<{ Params: { id: string } }>('/v1.0/servicePrincipals/:id', async (request, reply) => {
		const authorized = authorize(request, reply, WRITE_APPLICATIONS, 'removeApplication');
		if (isReply(authorized)) return authorized;
		if (!directory.removeApplication(authorized.user.tenantId, request.params.id)) {
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		}
		return reply.code(204).send();
	});

	app.get<{ Params: { id: string } }>(
		'/v1.0/servicePrincipals/:id/oauth2PermissionGrants',
		async (request, reply) => {
			const authorized = authorize(request, reply, READ_GRANTS, 'grant');
			if (isReply(authorized)) return authorized;
			const { tenantId } = authorized.user;
			if (directory.findApplication(tenantId, request.params.id) === null) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			const grants = directory.listGrantsOf(tenantId, request.params.id);
			const skipped = Number(readQuery(request.url).get('$skiptoken') ?? '0');
			const offset = Number.isInteger(skipped) && skipped >= 0 ? skipped : 0;
			const next = offset + GRANTS_PAGE_SIZE;
			const path = request.url.split('?')[0] ?? '';
			return {
				value: grants.slice(offset, next),
				...(next < grants.length
					? { '@odata.nextLink': `http://${request.headers.host}${path}?$skiptoken=${next}` }
					: {})
			};
		}
	);

	app.post('/v1.0/oauth2PermissionGrants', async (request, reply) => {
		const authorized = authorize(request, reply, WRITE_GRANTS, 'grant');
		if (isReply(authorized)) return authorized;
		const parsed = newGrant.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid grant.');
		}
		const { clientId, consentType, principalId, resourceId, scope } = parsed.data;
		const added = directory.addGrant(authorized.user.tenantId, {
			clientId,
			consentType,
			principalId: principalId ?? null,
			resourceId,
			scope
		});
		if (typeof added === 'string') {
			return sendGraphError(
				reply,
				400,
				'Request_BadRequest',
				added === 'exists' ? 'Permission entry already exists.' : 'Unable to find the object.'
			);
		}
		return reply.code(201).header('request-id', randomUUID()).send(added);
	});

	// A grant changes its permissions: "An oAuth2PermissionGrant can be updated to change which
	// delegated permissions are granted, by adding or removing items from the list in scopes".
	app.patch<{ Params: { id: string } }>(
		'/v1.0/oauth2PermissionGrants/:id',
		async (request, reply) => {
			const authorized = authorize(request, reply, WRITE_GRANTS, 'grant');
			if (isReply(authorized)) return authorized;
			const parsed = grantChange.safeParse(request.body);
			if (!parsed.success) {
				return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid grant.');
			}
			const updated = directory.updateGrantScope(
				authorized.user.tenantId,
				request.params.id,
				parsed.data.scope
			);
			if (updated === null) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			return reply.code(204).send();
		}
	);

	// What a tenant holds of the apps that act in it, for a test to check once a session ended.
	app.get<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/applications',
		async (request) => {
			const { tenantId } = request.params;
			return {
				applications: directory.listApplications(tenantId).map((application) => ({
					...application,
					grants: directory.listGrantsOf(tenantId, application.id).map((grant) => ({
						consentType: grant.consentType,
						principalId: grant.principalId,
						resource: directory.findApplication(tenantId, grant.resourceId)?.appId ?? null,
						scope: grant.scope
					}))
				}))
			};
		}
	);

	// Accounts of the tenant consented to the app for themselves alone, each with a grant of its own,
	// as the accounts of a tenant do before its admin consents for everyone.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/individual-grants',
		async (request, reply) => {
			const parsed = individualGrants.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected an app id and a count' });
			}
			for (let made = 0; made < parsed.data.count; made += 1) {
				const isMade = directory.consentForAccount(
					request.params.tenantId,
					parsed.data.appId,
					randomUUID(),
					['User.Read']
				);
				if (!isMade) return reply.code(404).send({ error: 'Unknown app' });
			}
			return reply.code(204).send();
		}
	);
}
