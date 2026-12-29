import type { FastifyInstance } from 'fastify';

import type { ApiContext } from './context.js';

// When the certificates of LINAGORA's apps end, for the platform admins alone, who renew them: no
// organization has one of its own.
export function registerCredentialsRoutes(api: FastifyInstance, context: ApiContext): void {
	const { reads } = context.platform;

	api.get(
		'/credentials',
		{ preHandler: context.requireRole('platform-admin') },
		async (_request, reply) => reply.send({ credentials: reads.listCredentials() })
	);
}
