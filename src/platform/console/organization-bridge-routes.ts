import type { FastifyInstance } from 'fastify';

import type { ConsoleApiContext } from './context.js';
import { getOrganizationScope } from './organization-scope.js';

// The creation of an organization's bridge, from the values the console proposed and the platform
// admin corrected: for platform admins alone, whatever organization the scope lets an organization
// admin open. It answers as the admin API's creation does, with the console's own view of the
// bridge, and `failed` names the step it stopped at, which is the homeserver's check when nothing
// was made.
export function registerOrganizationBridgeRoutes(
	scope: FastifyInstance,
	context: ConsoleApiContext
): void {
	const { changes } = context.platform;

	scope.post(
		'/bridge',
		{ preHandler: context.requireRole('platform-admin') },
		async (request, reply) => {
			const result = await changes.createBridge(
				request,
				getOrganizationScope(request).id,
				request.body
			);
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
