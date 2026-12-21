import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import type { ConsoleAccess } from './access.js';
import { getCaller } from './caller.js';
import { requireAccess, type ApiContext, type RouteHook } from './context.js';
import { registerOrganizationAllowlistRoutes } from './organization-allowlist-routes.js';
import { registerOrganizationBridgeRoutes } from './organization-bridge-routes.js';
import { registerOrganizationDirectoryRoutes } from './organization-directory-routes.js';
import { registerOrganizationOverviewRoutes } from './organization-overview-routes.js';
import { registerOrganizationTenantsRoutes } from './organization-tenants-routes.js';
import type { OrganizationScope } from './organization-scope.js';

// The shape of an organization's id in ldap-rest (its `ORG_ID_PATTERN`, `ldapSecurity.ts` of
// twake-ldap-rest, read 2026-12-20): it starts with a letter or a digit and goes on with letters,
// digits, dots, hyphens and underscores, 253 characters at most. Any other text names no
// organization, and never reaches the directory. Fastify's router answers 414 to a parameter of
// more than 100 characters, which no id of the chat control plane, a Kubernetes name, reaches.
const ORGANIZATION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,252}$/;

function isOrganizationId(text: string | null): text is string {
	return text !== null && ORGANIZATION_ID.test(text);
}

const paramsSchema = z.object({ organizationId: z.string() });

type ScopeVerdict =
	| { readonly kind: 'in scope'; readonly scope: OrganizationScope }
	| { readonly kind: 'refused' }
	| { readonly kind: 'not found' };

function computeScopeVerdict(access: ConsoleAccess, organizationId: string | null): ScopeVerdict {
	if (access.roles.includes('platform-admin')) {
		return isOrganizationId(organizationId)
			? {
					kind: 'in scope',
					scope: { id: organizationId, role: 'platform-admin', directoryOrganization: null }
				}
			: { kind: 'not found' };
	}
	// The id as the directory gave it, character for character: no other spelling opens an
	// organization.
	const own = access.organizations.find(({ id }) => id === organizationId);
	return own === undefined
		? { kind: 'refused' }
		: {
				kind: 'in scope',
				scope: { id: own.id, role: 'organization-admin', directoryOrganization: own }
			};
}

// Every route that names an organization goes through this check, which runs before its handler
// and before its body is read: a caller who is let in, then in the organization's scope.
function makeScopeCheck(context: ApiContext): RouteHook {
	return async (request, reply) => {
		await context.requireCaller(request, reply);
		if (reply.sent) return;
		const params = paramsSchema.safeParse(request.params);
		const organizationId = params.success ? params.data.organizationId : null;
		const access = await requireAccess(context, request, reply);
		if (access === null) return;
		const verdict = computeScopeVerdict(access, organizationId);
		switch (verdict.kind) {
			case 'in scope':
				request.organization = verdict.scope;
				return;
			case 'not found':
				await reply.code(404).send({ error: 'not found' });
				return;
			case 'refused':
				// A person told that an organization does not exist, where they are refused another that
				// does, would learn which exist: the same answer for both. What the address names is the
				// person's to write: the log keeps it only when it has the shape of an id.
				context.logger.info(
					{
						requestId: request.id,
						organization: isOrganizationId(organizationId) ? organizationId : null
					},
					`${getCaller(request).application} organization refused`
				);
				await reply.code(403).send({ error: 'forbidden' });
				return;
		}
	};
}

// The routes under /organizations/{id}, in a scope of their own: the caller's access to that
// organization is checked once, for the scope's every route, whatever its method and path, those
// no route serves included, and no route of the scope can be reached without it. `registerSections`
// adds the routes that the application has in it: the console's, below, and each other
// application's own, which have the same check.
export function registerOrganizationScope(
	api: FastifyInstance,
	context: ApiContext,
	registerSections: (scope: FastifyInstance) => void
): void {
	void api.register(
		async (scope) => {
			scope.decorateRequest('organization', null);
			scope.addHook('onRequest', makeScopeCheck(context));
			registerSections(scope);
			// What no route of the scope serves, for a person it lets in: the scope's hook runs for it too,
			// at the organization's own address as at any path under it, which a catch-all route would
			// not reach.
			scope.setNotFoundHandler(async (_request, reply) =>
				reply.code(404).send({ error: 'not found' })
			);
		},
		{ prefix: '/organizations/:organizationId' }
	);
}

// The console's sections of an organization, each in a file of its own, as `registerSessionRoutes`
// does for the session's.
export function registerOrganizationRoutes(api: FastifyInstance, context: ApiContext): void {
	registerOrganizationScope(api, context, (scope) => {
		registerOrganizationOverviewRoutes(scope, context);
		registerOrganizationBridgeRoutes(scope, context);
		registerOrganizationTenantsRoutes(scope, context);
		registerOrganizationAllowlistRoutes(scope, context);
		registerOrganizationDirectoryRoutes(scope, context);
	});
}
