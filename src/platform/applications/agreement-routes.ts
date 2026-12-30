import type { FastifyInstance } from 'fastify';

import type { ApiContext } from '../console/context.js';
import { getOrganizationScope } from '../console/organization-scope.js';

// The agreement that an organization gives before its first tenant connects (#578): Twake Pro shows the
// text to its admin, who accepts it in the organization's name, and reads again what was accepted. It is
// no route of the Twake dashboard's: LINAGORA accepts nothing for a customer.
export function registerTwakeProAgreementRoutes(scope: FastifyInstance, context: ApiContext): void {
	scope.get('/agreement', async (request, reply) =>
		reply.send({
			agreement: await context.platform.reads.readAgreement(getOrganizationScope(request).id)
		})
	);

	scope.post('/agreement', async (request, reply) => {
		const accepted = await context.platform.changes.acceptAgreement(
			request,
			getOrganizationScope(request).id,
			request.body
		);
		switch (accepted.kind) {
			case 'accepted':
				return reply.code(201).send({ agreement: accepted.agreement });
			case 'invalid':
				return reply.code(400).send({ error: 'invalid' });
			case 'not found':
				return reply.code(404).send({ error: 'not found' });
			case 'exists':
			case 'other version':
				return reply.code(409).send({ error: accepted.kind });
		}
	});
}
