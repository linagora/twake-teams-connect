import type { FastifyInstance } from 'fastify';

import type { ConsoleApiContext } from './context.js';

// The trace of the platform's changes, which a platform admin reads: every organization's, since
// it tells who changed what in each. Reading it changes nothing, and is itself no change to record.
export function registerTraceRoutes(api: FastifyInstance, context: ConsoleApiContext): void {
	const { reads } = context.platform;

	// A page of the trace, newest first: `before` is the `next` of the page before it, and an
	// `organization` narrows it to one. It answers the admin API's page as it is.
	api.get(
		'/trace',
		{ preHandler: context.requireRole('platform-admin') },
		async (request, reply) => {
			const read = await reads.readTrace(request.query);
			if (read.kind === 'invalid') {
				return reply.code(400).send({ error: 'invalid', issues: read.issues });
			}
			return reply.send(read.page);
		}
	);
}
