import type { FastifyInstance, FastifyReply } from 'fastify';

import { fetchPeopleListing } from './allowlist-people.js';
import { makeDirectoryFailureReporter, type ApiContext } from './context.js';
import { getOrganizationScope } from './organization-scope.js';
import type { ConsoleTenantChange } from './tenant-changes.js';

// What the Tenants section reads of an organization: its bridge's state, the tenants it holds, and
// the connection URLs not used yet. Every answer holds codes that the application words in its own
// languages, never a text of the platform's.
export function registerOrganizationTenantsReadRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.get('/tenants', async (request, reply) => {
		const read = await context.platform.reads.readOrganizationTenants(
			getOrganizationScope(request).id
		);
		return reply.send({
			bridge: read.bridge,
			tenants: { home: read.home, partners: read.partners },
			connections: read.connections,
			appId: read.appId
		});
	});
}

// What the Tenants section changes: the connection URLs it asks for and revokes, and the tenants it
// corrects and disconnects.
export function registerOrganizationTenantsChangeRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	const { changes } = context.platform;

	// The URL is in this answer alone: the platform keeps a hash of its token. A refusal that is about
	// people chosen with the URL names each, with what is wrong as the allowlist's refusals say it.
	scope.post('/connections', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const asked = await changes.askConnection(
			request,
			organization.id,
			request.body,
			(matrixUserIds) =>
				fetchPeopleListing(
					context.workplaceDirectory,
					organization.id,
					matrixUserIds,
					makeDirectoryFailureReporter(context, request, 'connection')
				)
		);
		switch (asked.kind) {
			case 'asked':
				return reply.code(201).send({ connection: asked.connection });
			case 'invalid':
				return reply.code(400).send({
					error: 'invalid',
					...(asked.issues.length === 0 ? {} : { issues: asked.issues })
				});
			case 'not listed':
				return reply.code(422).send({ error: 'not listed', issues: asked.issues });
			case 'directory unavailable':
				return reply.code(503).send({ error: 'unavailable' });
			case 'not found':
			case 'tenant not found':
				return reply.code(404).send({ error: asked.kind });
			case 'not running':
			case 'agreement required':
			case 'home tenant exists':
			case 'by hand':
			case 'too many pending':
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

	// A change of the tenants answers once they are saved: what the bridge does next, starting,
	// starting again or waiting for a home tenant, goes on after, and the section reads it from the
	// bridge's state.
	const sendTenantChange = (reply: FastifyReply, change: ConsoleTenantChange): FastifyReply => {
		switch (change.kind) {
			case 'saved':
				return reply.send({
					tenants: change.tenants,
					progress: change.progress,
					...(change.staysInTenant === undefined ? {} : { staysInTenant: change.staysInTenant })
				});
			case 'invalid':
				return reply.code(400).send({ error: 'invalid', issues: change.issues });
			case 'not found':
				return reply.code(404).send({ error: 'not found' });
			case 'not running':
				return reply.code(409).send({ error: 'not running' });
			case 'failed':
				return reply.code(502).send({ error: 'failed', step: change.step });
		}
	};

	scope.put<{ Params: { tenantId: string } }>('/tenants/:tenantId', async (request, reply) =>
		sendTenantChange(
			reply,
			await changes.correctTenant(
				request,
				getOrganizationScope(request).id,
				request.params.tenantId,
				request.body
			)
		)
	);

	scope.delete<{ Params: { tenantId: string } }>('/tenants/:tenantId', async (request, reply) =>
		sendTenantChange(
			reply,
			await changes.disconnectTenant(
				request,
				getOrganizationScope(request).id,
				request.params.tenantId
			)
		)
	);
}

// What the console has of the Tenants section: its reads and its changes.
export function registerOrganizationTenantsRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	registerOrganizationTenantsReadRoutes(scope, context);
	registerOrganizationTenantsChangeRoutes(scope, context);
}
