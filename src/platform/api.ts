import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import { httpUrl, tenantsSchema } from '../config.js';
import { isSameSecret } from '../infra/crypto.js';
import { reportError } from '../infra/errors.js';
import { fetchAllowlistLinks } from './bridges/allowlist-links.js';
import { createBridge, type BridgeRunnerDeps } from './bridges/creation.js';
import { deleteBridge } from './bridges/deletion.js';
import { fetchCopiedLinkPeriods } from './bridges/link-periods.js';
import { fetchLinkCount } from './bridges/links.js';
import { computeBridgeState, type BridgeViewState } from './bridges/states.js';
import { findBridge, listBridges, type BridgeRow } from './bridges/store.js';
import {
	changeTenantsOrAllowlist,
	toChangeIssue,
	type TenantsOrAllowlist
} from './bridges/tenants-and-allowlist.js';
import { kubernetesName } from './config.js';
import {
	computeBridgeStatement,
	computeStatements,
	formatMonth,
	parseMonth,
	type StatementBridge
} from './statements.js';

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

// What the API tells of each bridge in its list: never its secrets.
export interface BridgeSummary {
	readonly id: string;
	readonly organizationId: string;
	readonly serverName: string;
	readonly homeserverUrl: string;
	readonly twakeChatUrl: string;
	readonly state: BridgeViewState;
	readonly failedStep: string | null;
	readonly running: boolean;
	readonly exitsInRow: number;
	// Its links, broken ones included, or null when its process does not run or does not tell.
	readonly links: number | null;
	readonly createdAt: string;
	readonly deletedAt: string | null;
}

// What the API tells of one bridge: its tenants and allowlist too, in the bridge's formats.
export interface BridgeView extends BridgeSummary {
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

export function registerAdminApi(app: FastifyInstance, deps: BridgeRunnerDeps): void {
	const toBridgeSummary = async (bridge: BridgeRow): Promise<BridgeSummary> => {
		const status = deps.processes.getStatus(bridge.id);
		return {
			id: bridge.id,
			organizationId: bridge.organizationId,
			serverName: bridge.serverName,
			homeserverUrl: bridge.homeserverUrl,
			twakeChatUrl: bridge.twakeChatUrl,
			state: computeBridgeState(bridge.state, status),
			failedStep: bridge.failedStep,
			running: status.running,
			exitsInRow: status.exitsInRow,
			links: await fetchLinkCount(deps.processes.find(bridge.id)),
			createdAt: new Date(bridge.createdAt).toISOString(),
			deletedAt: bridge.deletedAt === null ? null : new Date(bridge.deletedAt).toISOString()
		};
	};
	const toBridgeView = async (bridge: BridgeRow): Promise<BridgeView> => ({
		...(await toBridgeSummary(bridge)),
		tenants: bridge.tenants,
		allowlist: bridge.allowlist
	});
	// A step that failed, and why, as the platform's own errors tell it.
	const sendFailure = async (
		reply: FastifyReply,
		step: string,
		reason: string,
		bridge: BridgeRow
	): Promise<FastifyReply> =>
		reply.code(502).send({ error: 'failed', step, reason, bridge: await toBridgeView(bridge) });
	// A change of a bridge's tenants or allowlist answers once its process runs with them.
	const changeOf = async (
		reply: FastifyReply,
		bridgeId: string,
		change: TenantsOrAllowlist
	): Promise<FastifyReply> => {
		const result = await changeTenantsOrAllowlist(deps, bridgeId, change);
		switch (result.kind) {
			case 'changed':
				return reply.send(await toBridgeView(result.bridge));
			case 'not found':
				return sendNotFound(reply);
			case 'not running':
				return reply
					.code(409)
					.send({ error: 'not running', bridge: await toBridgeView(result.bridge) });
			case 'invalid':
				return reply.code(400).send({ error: 'invalid', issues: result.issues });
			case 'failed':
				return sendFailure(reply, 'restart', result.reason, result.bridge);
		}
	};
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
					return reply
						.code(400)
						.send({ error: 'invalid', issues: parsed.error.issues.map(toChangeIssue) });
				}
				const result = await createBridge(deps, parsed.data);
				switch (result.kind) {
					case 'created':
						return reply.code(201).send(await toBridgeView(result.bridge));
					case 'exists':
						return reply
							.code(409)
							.send({ error: 'exists', bridge: await toBridgeView(result.bridge) });
					case 'failed':
						return sendFailure(reply, result.step, result.reason, result.bridge);
				}
			});
			api.get('/bridges', async (_request, reply) => {
				const bridges = await listBridges(deps.database);
				return reply.send({ bridges: await Promise.all(bridges.map(toBridgeSummary)) });
			});
			api.get<{ Params: { id: string } }>('/bridges/:id', async (request, reply) => {
				const bridge = await findBridge(deps.database, request.params.id);
				if (bridge === null) return sendNotFound(reply);
				return reply.send(await toBridgeView(bridge));
			});
			api.put<{ Params: { id: string } }>('/bridges/:id/tenants', (request, reply) =>
				changeOf(reply, request.params.id, { kind: 'tenants', tenants: request.body })
			);
			api.put<{ Params: { id: string } }>('/bridges/:id/allowlist', (request, reply) =>
				changeOf(reply, request.params.id, { kind: 'allowlist', allowlist: request.body })
			);
			// A deletion answers once the bridge and its data are gone, or with the step that failed.
			api.delete<{ Params: { id: string } }>('/bridges/:id', async (request, reply) => {
				const result = await deleteBridge(deps, request.params.id);
				switch (result.kind) {
					case 'deleted':
						return reply.send(await toBridgeView(result.bridge));
					case 'not found':
						return sendNotFound(reply);
					case 'failed':
						return sendFailure(reply, result.step, result.reason, result.bridge);
				}
			});
			// The links' states, read from the bridge's database whether its process runs or not.
			api.get<{ Params: { id: string } }>('/bridges/:id/allowlist', async (request, reply) => {
				const bridge = await findBridge(deps.database, request.params.id);
				if (bridge === null) return sendNotFound(reply);
				return reply.send({ allowlist: await fetchAllowlistLinks(deps, bridge) });
			});
			api.get<{ Params: { month: string } }>('/statements/:month', async (request, reply) => {
				const month = parseMonth(request.params.month);
				if (month === null) return sendInvalidMonth(reply);
				const [bridges, periods] = await Promise.all([
					listBridges(deps.database),
					fetchCopiedLinkPeriods(deps.database)
				]);
				return reply.send({
					month: formatMonth(month),
					bridges: computeStatements(bridges.map(toStatementBridge), periods, month)
				});
			});
			api.get<{ Params: { id: string; month: string } }>(
				'/bridges/:id/statements/:month',
				async (request, reply) => {
					const month = parseMonth(request.params.month);
					if (month === null) return sendInvalidMonth(reply);
					const bridge = await findBridge(deps.database, request.params.id);
					if (bridge === null) return sendNotFound(reply);
					const periods = await fetchCopiedLinkPeriods(deps.database, bridge.id);
					return reply.send({
						month: formatMonth(month),
						...computeBridgeStatement(toStatementBridge(bridge), periods, month)
					});
				}
			);
		},
		{ prefix: API_PREFIX }
	);
}

function toStatementBridge(bridge: BridgeRow): StatementBridge {
	return {
		id: bridge.id,
		organizationId: bridge.organizationId,
		deleted: bridge.state === 'deleted'
	};
}

function sendNotFound(reply: FastifyReply): FastifyReply {
	return reply.code(404).send({ error: 'not found' });
}

function sendInvalidMonth(reply: FastifyReply): FastifyReply {
	return reply
		.code(400)
		.send({ error: 'invalid', issues: [{ path: 'month', message: 'Not a month, as YYYY-MM' }] });
}
