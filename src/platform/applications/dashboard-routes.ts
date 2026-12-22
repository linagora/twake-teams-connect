import type { FastifyInstance } from 'fastify';

import type { ApiContext } from '../console/context.js';
import { getOrganizationScope } from '../console/organization-scope.js';

// The Twake dashboard's list of organizations: the control plane's, each with its bridge if it has
// one, and the bridges whose organization the control plane no longer deploys. When the control
// plane does not answer, the list says so, as the console's does, and tells no organization. It
// is the platform admin's, as the console's is, and the Twake dashboard is one.
export function registerDashboardListRoutes(api: FastifyInstance, context: ApiContext): void {
	api.get(
		'/organizations',
		{ preHandler: context.requireRole('platform-admin') },
		async (_request, reply) => {
			const read = await context.platform.reads.listOrganizationsWithTenants();
			if (read.kind === 'control plane unavailable') {
				return reply.code(502).send({ error: 'control plane unavailable' });
			}
			return reply.send({ organizations: read.organizations });
		}
	);
}

// One organization, in the organization's scope: where the Twake dashboard opens any, by its id.
// Without the control plane's answer, it still tells the organization's bridge, which the platform
// holds itself; an organization with none is then not known to exist. The Twake dashboard creates
// the bridge of the organization too, as the console does, and tells it with the tenants it holds:
// a creation that resumes one that did not end, with its home tenant, is answered with 202 once its
// request is saved, since its registrations and its start take minutes.
export function registerDashboardOrganizationRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.post(
		'/bridge',
		{ preHandler: context.requireRole('platform-admin') },
		async (request, reply) => {
			const result = await context.platform.changes.startBridgeCreation(
				request,
				getOrganizationScope(request).id,
				request.body
			);
			switch (result.kind) {
				case 'created':
					return reply.code(201).send({ bridge: result.bridge });
				case 'going on':
					return reply.code(202).send({ bridge: result.bridge });
				case 'exists':
					return reply.code(409).send({ error: 'exists', bridge: result.bridge });
				case 'invalid':
					return reply.code(400).send({ error: 'invalid', issues: result.issues });
				case 'not found':
					return reply.code(404).send({ error: 'not found' });
				case 'failed':
					return reply.code(502).send({
						error: 'failed',
						step: result.step,
						reason: result.reason,
						...(result.bridge === null ? {} : { bridge: result.bridge })
					});
			}
		}
	);

	scope.get('/', async (request, reply) => {
		const read = await context.platform.reads.readOrganizationDetails(
			getOrganizationScope(request).id
		);
		switch (read.kind) {
			case 'read':
				return reply.send(read.organization);
			case 'not found':
				return reply.code(404).send({ error: 'not found' });
			case 'control plane unavailable':
				return reply.code(502).send({ error: 'control plane unavailable' });
		}
	});
}
