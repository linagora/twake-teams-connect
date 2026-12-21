import type { FastifyInstance, FastifyRequest } from 'fastify';

import type { Logger } from '../../infra/logger.js';
import type { DirectoryOrganization } from '../directory/ldap-rest.js';
import type { ConsoleRole } from './identity.js';

declare module 'fastify' {
	interface FastifyRequest {
		organization: OrganizationScope | null;
	}
}

// The organization a route behind the organization's scope answers about: one that the caller may
// open, as a platform admin, who may open any, or as an organization admin of it.
export interface OrganizationScope {
	readonly id: string;
	// The role the caller was let in with: a platform admin's when they have it, whatever the
	// directory says of them, else an organization admin's. The trace keeps it as the role they acted
	// in.
	readonly role: ConsoleRole;
	// What the directory says of the organization, known when it is one of an organization admin's.
	readonly directoryOrganization: DirectoryOrganization | null;
}

export function getOrganizationScope(request: FastifyRequest): OrganizationScope {
	if (request.organization === null) {
		throw new Error('The route is not behind the organization scope');
	}
	return request.organization;
}

// A segment after `/organizations/` names an organization, or what is under one. The organizations'
// own address, `/organizations`, is no route of the scope.
const NAMES_AN_ORGANIZATION = /\/organizations\/[^/]/;

// The scope's check runs for every route the scope holds and for no other: a route that names an
// organization and is registered anywhere else has no check, and nothing to say it is missing, so
// the platform does not start with it. Only the scope gives the request an `organization`.
export function refuseRoutesOutsideOrganizationScope(api: FastifyInstance, logger: Logger): void {
	api.addHook('onRoute', function refuseRoute(route) {
		if (NAMES_AN_ORGANIZATION.test(route.url) && !this.hasRequestDecorator('organization')) {
			// The error's message stays out of the platform's logs, which say why it stopped.
			logger.fatal({ route: route.url }, 'a route that names an organization has no scope');
			throw new Error('A route that names an organization goes in its scope');
		}
	});
}
