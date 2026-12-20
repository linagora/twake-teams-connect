import type { FastifyInstance } from 'fastify';

import type { ConsoleApiContext } from './context.js';

// The organizations a platform admin sees and creates a bridge for. Each route is behind the role
// that sees every organization: the console tells nothing of them to anyone else.
export function registerOrganizationsRoutes(
	api: FastifyInstance,
	context: ConsoleApiContext
): void {
	const { reads, changes } = context.platform;
	const requirePlatformAdmin = context.requireRole('platform-admin');

	api.get('/organizations', { preHandler: requirePlatformAdmin }, async (_request, reply) => {
		const read = await reads.listOrganizations();
		if (read.kind === 'control plane unavailable') {
			return reply.code(502).send({ error: 'control plane unavailable' });
		}
		return reply.send({ organizations: read.organizations });
	});

	// The creation of an organization's bridge, from the values the console proposed and the platform
	// admin corrected. It answers as the admin API's creation does, with the console's own view of the
	// bridge, and `failed` names the step it stopped at, which is the homeserver's check when nothing
	// was made.
	api.post<{ Params: { id: string } }>(
		'/organizations/:id/bridge',
		{ preHandler: requirePlatformAdmin },
		async (request, reply) => {
			const result = await changes.createBridge(request, request.params.id, request.body);
			switch (result.kind) {
				case 'created':
					return reply.code(201).send({ bridge: result.bridge });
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
}
