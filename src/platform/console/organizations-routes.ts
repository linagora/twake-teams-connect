import type { FastifyInstance } from 'fastify';

import type { ConsoleApiContext } from './context.js';

// The organizations a platform admin sees, behind the role that sees every organization: the
// console tells nothing of them to anyone else. The creation of one's bridge names an organization,
// so that it is a route of the organization's scope (organization-bridge-routes.ts).
export function registerOrganizationsRoutes(
	api: FastifyInstance,
	context: ConsoleApiContext
): void {
	const { reads } = context.platform;
	const requirePlatformAdmin = context.requireRole('platform-admin');

	api.get('/organizations', { preHandler: requirePlatformAdmin }, async (_request, reply) => {
		const read = await reads.listOrganizations();
		if (read.kind === 'control plane unavailable') {
			return reply.code(502).send({ error: 'control plane unavailable' });
		}
		return reply.send({ organizations: read.organizations });
	});
}
