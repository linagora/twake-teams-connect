import type { FastifyInstance } from 'fastify';

import type { ApiContext } from '../console/context.js';

// The Twake dashboard's trace: every organization's changes, newest first, a page at a time, and
// the people who made them. It is the platform admin's, as the console's is, and the Twake
// dashboard is one. Reading it changes nothing, and is itself no change to record.
export function registerDashboardTraceRoutes(api: FastifyInstance, context: ApiContext): void {
	const { reads } = context.platform;

	api.get(
		'/trace',
		{ preHandler: context.requireRole('platform-admin') },
		async (request, reply) => {
			const read = await reads.readDashboardTrace(request.query);
			if (read.kind === 'invalid') return reply.code(400).send({ error: 'invalid' });
			return reply.send(read.page);
		}
	);

	// For a screen to offer in its filter by person.
	api.get(
		'/trace/people',
		{ preHandler: context.requireRole('platform-admin') },
		async (request, reply) => {
			const read = await reads.readDashboardTracePeople(request.query);
			if (read.kind === 'invalid') return reply.code(400).send({ error: 'invalid' });
			return reply.send(read.people);
		}
	);
}
