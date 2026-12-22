import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { ApiContext } from '../console/context.js';
import { getOrganizationScope, type OrganizationScope } from '../console/organization-scope.js';
import type { StatementRead } from '../console/statement-reads.js';
import { fetchOrganizationStatement, type StatementViewRead } from './statement-answers.js';

// What a statement route hands over, or why it has none, as every route of the statements says it:
// a month that is none is invalid, and one that has no statement, before the first or after the
// current month, is not found.
function sendRead<T>(
	reply: FastifyReply,
	read: StatementRead<T>,
	send: (value: T) => FastifyReply
): FastifyReply {
	if (read.kind === 'read') return send(read.value);
	return read.kind === 'invalid'
		? reply.code(400).send({ error: 'invalid' })
		: reply.code(404).send({ error: 'not found' });
}

// Where an organization's domain comes from: the directory's for Twake Pro, which acts for an
// organization the directory lists, and the control plane's for the Twake dashboard, which opens any.
type FindDomain = (organization: OrganizationScope) => Promise<string | null>;

// An organization's statement of a month, in the organization's scope.
function registerOrganizationStatementRoutes(
	scope: FastifyInstance,
	context: ApiContext,
	findDomain: FindDomain
): void {
	const readStatement = (
		request: FastifyRequest<{ Params: { month: string } }>
	): Promise<StatementViewRead> => {
		const organization = getOrganizationScope(request);
		return fetchOrganizationStatement(context, request, organization.id, request.params.month, () =>
			findDomain(organization)
		);
	};
	scope.get<{ Params: { month: string } }>('/statements/:month', async (request, reply) =>
		sendRead(reply, await readStatement(request), (statement) => reply.send(statement))
	);
}

// Twake Pro's statements, in the scope of the organization it acts for: the months that have one,
// and a month's.
export function registerTwakeProStatementRoutes(scope: FastifyInstance, context: ApiContext): void {
	scope.get('/statements', async (request, reply) =>
		reply.send(await context.platform.reads.readStatementMonths(getOrganizationScope(request).id))
	);
	registerOrganizationStatementRoutes(
		scope,
		context,
		async (organization) => organization.directoryOrganization?.domain ?? null
	);
}

// The Twake dashboard's statement of one organization, in the organization's scope, where it opens
// any by its id.
export function registerDashboardOrganizationStatementRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	registerOrganizationStatementRoutes(scope, context, (organization) =>
		context.platform.reads.readDeploymentDomain(organization.id)
	);
}

// The Twake dashboard's statements of every organization: the months that have one, and a month's,
// one line per organization. They are the platform admin's, as the dashboard's list is.
export function registerDashboardStatementRoutes(api: FastifyInstance, context: ApiContext): void {
	const preHandler = context.requireRole('platform-admin');
	api.get('/statements', { preHandler }, async (_request, reply) =>
		reply.send(await context.platform.reads.readStatementMonths(null))
	);
	api.get<{ Params: { month: string } }>(
		'/statements/:month',
		{ preHandler },
		async (request, reply) =>
			sendRead(
				reply,
				await context.platform.reads.readMonthStatements(request.params.month),
				(statements) => reply.send(statements)
			)
	);
}
