import type { FastifyError, FastifyInstance } from 'fastify';
import { z } from 'zod';

import { httpUrl, tenantsSchema } from '../config.js';
import { isSameSecret } from '../infra/crypto.js';
import { reportError } from '../infra/errors.js';
import { createBridge, type BridgeRunnerDeps } from './bridges/creation.js';
import { findBridge, listBridges, type BridgeRow } from './bridges/store.js';
import { kubernetesName } from './config.js';

// The admin API, on the internal listener alone, for the platform admins and their command line,
// with the platform's admin token.
export const API_PREFIX = '/api';

// An organization's id names its values Secret, `twake-chat-values-<orgId>`, which Kubernetes
// keeps under 64 characters.
const organizationId = kubernetesName.max(40);
const serverName = z
	.string()
	.regex(/^[a-z0-9-]+(\.[a-z0-9-]+)*(:\d+)?$/i, 'Not a server name')
	.max(255);

// A bridge needs its tenants to start: the home tenant at least, in the bridge's format.
const bridgeRequestSchema = z.object({
	organizationId,
	serverName,
	homeserverUrl: httpUrl,
	twakeChatUrl: httpUrl,
	tenants: tenantsSchema
});

// What the API tells of a bridge: never its secrets.
export interface BridgeView {
	readonly id: string;
	readonly organizationId: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	readonly state: string;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly createdAt: string;
}

export function registerAdminApi(app: FastifyInstance, deps: BridgeRunnerDeps): void {
	const toBridgeView = (bridge: BridgeRow): BridgeView => ({
		id: bridge.id,
		organizationId: bridge.organizationId,
		serverName: bridge.serverName,
		homeserverUrl: bridge.homeserverUrl,
		twakeChatUrl: bridge.twakeChatUrl,
		state: bridge.state,
		failedStep: bridge.failedStep,
		running: deps.processes.find(bridge.id)?.isRunning() ?? false,
		createdAt: new Date(bridge.createdAt).toISOString()
	});
	// A scope of its own keeps its token check and its error handler off the probes and the
	// bridges' paths.
	void app.register(
		async (api) => {
			api.addHook('onRequest', async (request, reply) => {
				const given = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
				if (given === undefined || !isSameSecret(given, deps.config.adminToken)) {
					await reply.code(401).send({ error: 'unauthorized' });
				}
			});
			// A body Fastify cannot read is a bad request; any other failure reports itself, and its
			// answer names no message.
			api.setErrorHandler(async (error: FastifyError, request, reply) => {
				if ((error.statusCode ?? 500) < 500) {
					return reply.code(error.statusCode ?? 400).send({ error: 'bad request' });
				}
				reportError(deps.logger, error, { requestId: request.id }, 'admin request failed');
				return reply.code(500).send({ error: 'failed' });
			});
			api.post('/bridges', async (request, reply) => {
				const parsed = bridgeRequestSchema.safeParse(request.body);
				if (!parsed.success) {
					return reply.code(400).send({
						error: 'invalid',
						issues: parsed.error.issues.map((issue) => ({
							path: issue.path.join('.'),
							message: issue.message
						}))
					});
				}
				const result = await createBridge(deps, parsed.data);
				switch (result.kind) {
					case 'created':
						return reply.code(201).send(toBridgeView(result.bridge));
					case 'exists':
						return reply.code(409).send({ error: 'exists', bridge: toBridgeView(result.bridge) });
					case 'failed':
						return reply.code(502).send({
							error: 'failed',
							step: result.step,
							reason: result.reason,
							bridge: toBridgeView(result.bridge)
						});
				}
			});
			api.get('/bridges', async (_request, reply) => {
				const bridges = await listBridges(deps.database);
				return reply.send({ bridges: bridges.map(toBridgeView) });
			});
			api.get<{ Params: { id: string } }>('/bridges/:id', async (request, reply) => {
				const bridge = await findBridge(deps.database, request.params.id);
				if (bridge === null) return reply.code(404).send({ error: 'not found' });
				return reply.send(toBridgeView(bridge));
			});
		},
		{ prefix: API_PREFIX }
	);
}
