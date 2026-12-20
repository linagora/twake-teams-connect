import type { FastifyInstance } from 'fastify';

import type { ConsoleApiContext } from './context.js';
import { getOrganizationScope } from './organization-scope.js';

// What the Tenants section reads and changes of an organization: its bridge's state, the tenants it
// holds, and the connection URLs not used yet. Every answer holds codes the console words in its
// own languages, never a text of the platform's.
export function registerOrganizationTenantsRoutes(
	scope: FastifyInstance,
	context: ConsoleApiContext
): void {
	const { reads } = context.platform;

	scope.get('/tenants', async (request, reply) => {
		const read = await reads.readOrganizationTenants(getOrganizationScope(request).id);
		return reply.send({
			bridge: read.bridge,
			tenants: { home: read.home, partners: read.partners },
			connections: read.connections,
			appId: read.appId
		});
	});
}
