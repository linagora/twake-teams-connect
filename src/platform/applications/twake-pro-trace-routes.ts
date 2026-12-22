import type { FastifyInstance } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { ApiContext } from '../console/context.js';
import { getOrganizationScope } from '../console/organization-scope.js';
import type { LdapRestError } from '../directory/ldap-rest.js';
import {
	fetchNamedTracePage,
	fetchNamedTracePeople,
	makeTenantNames,
	type TraceNaming
} from './trace-names.js';

// An organization's trace as its admin reads it in Twake Pro, behind the organization's scope: its
// changes newest first, a page at a time, and the people who made them. The platform masks the
// authors itself (trace/mask.ts) before the routes see a record, so that nothing here can tell what
// it was not given. Reading changes nothing, and is itself no change to record.
export function registerTwakeProTraceRoutes(scope: FastifyInstance, context: ApiContext): void {
	const { reads } = context.platform;
	const makeNaming = (request: { readonly id: string }, organizationId: string): TraceNaming => ({
		directory: context.workplaceDirectory,
		organizationId,
		// The error holds no address and the request is told by its id: the log has neither a person
		// nor a name.
		onFailure: (error: LdapRestError): void =>
			reportError(
				context.logger,
				error,
				{ requestId: request.id },
				'twake-pro trace directory failed'
			)
	});

	scope.get('/trace', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const read = await reads.readOrganizationTrace(organization.id, request.query);
		if (read.kind === 'invalid') return reply.code(400).send({ error: 'invalid' });
		const bridge = await reads.readOrganizationBridge(organization.id);
		return reply.send(
			await fetchNamedTracePage(
				makeNaming(request, organization.id),
				read.page,
				makeTenantNames(bridge)
			)
		);
	});

	// For a screen to offer in its filter by person.
	scope.get('/trace/people', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const read = await reads.readOrganizationTracePeople(organization.id, request.query);
		if (read.kind === 'invalid') return reply.code(400).send({ error: 'invalid' });
		return reply.send(
			await fetchNamedTracePeople(makeNaming(request, organization.id), read.people)
		);
	});
}
