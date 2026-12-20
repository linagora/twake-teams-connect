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
	const { reads, changes } = context.platform;

	scope.get('/tenants', async (request, reply) => {
		const read = await reads.readOrganizationTenants(getOrganizationScope(request).id);
		return reply.send({
			bridge: read.bridge,
			tenants: { home: read.home, partners: read.partners },
			connections: read.connections,
			appId: read.appId
		});
	});

	// The URL is in this answer alone: the platform keeps a hash of its token.
	scope.post('/connections', async (request, reply) => {
		const asked = await changes.askConnection(
			request,
			getOrganizationScope(request).id,
			request.body
		);
		switch (asked.kind) {
			case 'asked':
				return reply.code(201).send({ connection: asked.connection });
			case 'invalid':
				return reply.code(400).send({ error: 'invalid' });
			case 'not found':
				return reply.code(404).send({ error: 'not found' });
			case 'not running':
			case 'home tenant exists':
				return reply.code(409).send({ error: asked.kind });
		}
	});

	// The reason a URL cannot be revoked is the one its page gives: used, expired or revoked.
	scope.delete<{ Params: { connectionId: string } }>(
		'/connections/:connectionId',
		async (request, reply) => {
			const revoked = await changes.revokeConnection(
				request,
				getOrganizationScope(request).id,
				request.params.connectionId
			);
			switch (revoked.kind) {
				case 'revoked':
					return reply.send({ connection: revoked.connection });
				case 'not found':
					return reply.code(404).send({ error: 'not found' });
				case 'spent':
					return reply.code(409).send({ error: revoked.reason });
			}
		}
	);
}
