import type { FastifyError, FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import { httpUrl, serverName, tenantId, tenantsSchema } from '../config.js';
import { isSameSecret } from '../infra/crypto.js';
import { reportError } from '../infra/errors.js';
import { signatureSchema } from './agreement/record.js';
import { findAgreement } from './agreement/store.js';
import { describeAgreement } from './agreement/view.js';
import { fetchAllowlistLinks } from './bridges/allowlist-links.js';
import type { BridgeRunnerDeps } from './bridges/creation.js';
import { fetchCopiedLinkPeriods } from './bridges/link-periods.js';
import { findBridge, listBridges, type BridgeRow } from './bridges/store.js';
import { summarizeBridge, type BridgeSummary } from './bridges/summary.js';
import {
	toChangeIssue,
	type ChangeResult,
	type TenantsOrAllowlist
} from './bridges/tenants-and-allowlist.js';
import { bridgeLanguage, organizationId } from './config.js';
import { fetchPendingConnections } from './connections/pending.js';
import { askedPeopleSchema } from './connections/people.js';
import type { ConnectionRow, RevokedConnectionRow } from './connections/store.js';
import { describeHeldTenants } from './connections/setups.js';
import {
	CONNECTION_ROLES,
	type ConnectionFailure,
	type ConnectionRole,
	type ExpectedPerson
} from './schema.js';
import {
	computeBridgeStatement,
	computeStatements,
	formatMonth,
	parseMonth,
	type StatementBridge
} from './statements.js';
import {
	askConnectionAs,
	changeHomeserverUrlAs,
	changeFileUrlsAs,
	changeLanguageAs,
	changeTenantsOrAllowlistAs,
	createBridgeAs,
	deleteBridgeAs,
	recordAgreementAs,
	recordInvalidAgreement,
	recordInvalidAsk,
	recordInvalidCreation,
	revokeConnectionAs
} from './trace/changes.js';
import { parseTraceQuery } from './trace/query.js';
import { makeAdminTracePage } from './trace/admin-page.js';
import { COMMAND_LINE } from './trace/recording.js';
import { fetchTracePage } from './trace/store.js';

// The admin API, on the internal listener alone, for the platform admins and their command line,
// with the platform's admin token.
export const API_PREFIX = '/api';

// A bridge needs its tenants to start: the home tenant at least, in the bridge's format. Without
// tenants, it waits for its home tenant, so that a key it does not know is refused: a mistyped
// `tenants` would otherwise create a bridge that waits.
const bridgeRequestSchema = z.strictObject({
	organizationId,
	serverName,
	homeserverUrl: httpUrl,
	twakeChatUrl: httpUrl,
	language: bridgeLanguage.optional(),
	tenants: tenantsSchema.optional()
});

// The tenant a connection URL connects is the bridge's home tenant or one of its partner tenants, with
// the people it gives access to as it connects, if the ask chooses some, and an update URL is for a tenant
// that the bridge holds already, which it names by its id: one or the other, and nothing else, so that a
// mistyped key asks for nothing.
const connectionRequestSchema = z.union([
	z.strictObject({ role: z.enum(CONNECTION_ROLES), people: askedPeopleSchema.optional() }),
	z.strictObject({ tenantId })
]);

// What the API tells of a connection URL it gives: the URL itself, which holds the token that the
// platform keeps no copy of, and which no other answer repeats.
export interface ConnectionView {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: ConnectionRole;
	// The tenant that an update URL is for, null for a connection URL.
	readonly tenantId: string | null;
	// The people chosen with a connection URL, none for an update URL.
	readonly people: readonly ExpectedPerson[];
	readonly url: string;
	readonly expiresAt: string;
}

// What the API tells of a connection URL that is pending, neither used, nor expired, nor revoked:
// never the URL, whose token the platform keeps no copy of.
export interface PendingConnectionView {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: ConnectionRole;
	readonly tenantId: string | null;
	readonly people: readonly ExpectedPerson[];
	readonly createdAt: string;
	readonly expiresAt: string;
	// Why the last attempt through the URL failed, by the words of its page, and when.
	readonly failure: { readonly reason: ConnectionFailure; readonly at: string } | null;
}

// What the API tells of a connection URL it revoked.
export interface RevokedConnectionView {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: ConnectionRole;
	readonly tenantId: string | null;
	readonly expiresAt: string;
	readonly revokedAt: string;
}

// What the API tells of one bridge: its tenants and allowlist too, in the bridge's formats.
export interface BridgeView extends BridgeSummary {
	readonly tenants: unknown;
	readonly allowlist: unknown;
}

export function registerAdminApi(app: FastifyInstance, deps: BridgeRunnerDeps): void {
	const toBridgeSummary = (bridge: BridgeRow): Promise<BridgeSummary> =>
		summarizeBridge(deps.processes, bridge);
	const toBridgeView = async (bridge: BridgeRow): Promise<BridgeView> => ({
		...(await toBridgeSummary(bridge)),
		tenants: await describeHeldTenants(deps.database, bridge),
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
	// A change of a bridge's settings answers once its process runs with them.
	const answerChange = async (reply: FastifyReply, result: ChangeResult): Promise<FastifyReply> => {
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
				return sendFailure(reply, result.step, result.reason, result.bridge);
		}
	};
	const changeOf = async (
		reply: FastifyReply,
		bridgeId: string,
		change: TenantsOrAllowlist
	): Promise<FastifyReply> =>
		answerChange(reply, await changeTenantsOrAllowlistAs(deps, COMMAND_LINE, bridgeId, change));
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
					// The trace names the organization only once it is one an organization's id can be.
					const asked = z.object({ organizationId }).safeParse(request.body);
					await recordInvalidCreation(
						deps,
						COMMAND_LINE,
						asked.success ? asked.data.organizationId : null
					);
					return reply
						.code(400)
						.send({ error: 'invalid', issues: parsed.error.issues.map(toChangeIssue) });
				}
				const result = await createBridgeAs(deps, COMMAND_LINE, parsed.data);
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
			// The address the bridge reaches its homeserver at, which the bridge reads as it starts, or
			// the pattern's, which the bridge then follows.
			api.put<{ Params: { id: string } }>('/bridges/:id/homeserver-url', async (request, reply) =>
				answerChange(
					reply,
					await changeHomeserverUrlAs(deps, COMMAND_LINE, request.params.id, request.body)
				)
			);
			// The bridge's language, which the bridge reads as it starts.
			api.put<{ Params: { id: string } }>('/bridges/:id/language', async (request, reply) =>
				answerChange(
					reply,
					await changeLanguageAs(deps, COMMAND_LINE, request.params.id, request.body)
				)
			);
			// Whether the bridge sends files as file URLs, which the bridge reads as it starts.
			api.put<{ Params: { id: string } }>('/bridges/:id/file-urls', async (request, reply) =>
				answerChange(
					reply,
					await changeFileUrlsAs(deps, COMMAND_LINE, request.params.id, request.body)
				)
			);
			// The agreement of the bridge's organization, without which no connection URL is given: what
			// was accepted, or the text to accept.
			api.get<{ Params: { id: string } }>('/bridges/:id/agreement', async (request, reply) => {
				const bridge = await findBridge(deps.database, request.params.id);
				if (bridge === null) return sendNotFound(reply);
				return reply.send(describeAgreement(await findAgreement(deps.database, bridge.id)));
			});
			// An agreement signed on paper: its admin accepts it online in Twake Pro.
			api.post<{ Params: { id: string } }>('/bridges/:id/agreement', async (request, reply) => {
				const signed = signatureSchema.safeParse(request.body);
				if (!signed.success) {
					await recordInvalidAgreement(deps, COMMAND_LINE, request.params.id);
					return reply
						.code(400)
						.send({ error: 'invalid', issues: signed.error.issues.map(toChangeIssue) });
				}
				const result = await recordAgreementAs(deps, COMMAND_LINE, request.params.id, signed.data);
				switch (result.kind) {
					case 'recorded':
						return reply.code(201).send(describeAgreement(result.agreement));
					case 'exists':
						return reply.code(409).send({ error: result.kind });
					case 'not found':
						return sendNotFound(reply);
				}
			});
			// The URL a tenant admin opens to connect their tenant to the bridge, which is only here.
			api.post<{ Params: { id: string } }>('/bridges/:id/connections', async (request, reply) => {
				const parsed = connectionRequestSchema.safeParse(request.body);
				if (!parsed.success) {
					await recordInvalidAsk(deps, COMMAND_LINE, request.params.id);
					return reply
						.code(400)
						.send({ error: 'invalid', issues: parsed.error.issues.map(toChangeIssue) });
				}
				const result = await askConnectionAs(
					deps,
					COMMAND_LINE,
					request.params.id,
					'role' in parsed.data
						? { kind: 'connect', role: parsed.data.role, people: parsed.data.people ?? [] }
						: { kind: 'update', tenantId: parsed.data.tenantId }
				);
				switch (result.kind) {
					case 'asked':
						return reply.code(201).send({
							id: result.connection.id,
							bridgeId: result.connection.bridgeId,
							role: result.connection.role,
							tenantId: result.connection.forTenantId,
							people: result.connection.people,
							url: result.url,
							expiresAt: result.connection.expiresAt.toISOString()
						} satisfies ConnectionView);
					case 'invalid people':
						return reply.code(400).send({
							error: 'invalid',
							issues: result.issues.map(({ index, field, message }) => ({
								path: `people.${String(index)}.${field}`,
								message
							}))
						});
					case 'not found':
						return sendNotFound(reply);
					case 'not running':
						return reply
							.code(409)
							.send({ error: 'not running', bridge: await toBridgeView(result.bridge) });
					case 'agreement required':
					case 'home tenant exists':
					case 'by hand':
						return reply.code(409).send({ error: result.kind });
					case 'tenant not found':
						return reply.code(404).send({ error: result.kind });
				}
			});
			// The URLs still pending, for the platform admin to see before they give another.
			api.get<{ Params: { id: string } }>('/bridges/:id/connections', async (request, reply) => {
				const result = await fetchPendingConnections(deps, request.params.id);
				if (result.kind === 'not found') return sendNotFound(reply);
				return reply.send({ connections: result.connections.map(toPendingConnectionView) });
			});
			// A URL revoked serves no more. One that connected a tenant, expired or was revoked already is
			// refused with the reason its page gives.
			api.delete<{ Params: { id: string; connectionId: string } }>(
				'/bridges/:id/connections/:connectionId',
				async (request, reply) => {
					const result = await revokeConnectionAs(
						deps,
						COMMAND_LINE,
						request.params.id,
						request.params.connectionId
					);
					switch (result.kind) {
						case 'revoked':
							return reply.send(toRevokedConnectionView(result.connection));
						case 'not found':
							return sendNotFound(reply);
						case 'spent':
							return reply.code(409).send({ error: result.reason });
					}
				}
			);
			// A deletion answers once the bridge and its data are gone, or with the step that failed.
			api.delete<{ Params: { id: string } }>('/bridges/:id', async (request, reply) => {
				const result = await deleteBridgeAs(deps, COMMAND_LINE, request.params.id);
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
			// The trace, newest first, a page at a time: `before` is the `next` of the page before it.
			api.get('/trace', async (request, reply) => {
				const parsed = parseTraceQuery(request.query);
				if (parsed.kind === 'invalid') {
					return reply.code(400).send({ error: 'invalid', issues: parsed.issues });
				}
				return reply.send(makeAdminTracePage(await fetchTracePage(deps.database, parsed.query)));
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

function toPendingConnectionView(connection: ConnectionRow): PendingConnectionView {
	return {
		id: connection.id,
		bridgeId: connection.bridgeId,
		role: connection.role,
		tenantId: connection.forTenantId,
		people: connection.people,
		createdAt: connection.createdAt.toISOString(),
		expiresAt: connection.expiresAt.toISOString(),
		failure:
			connection.failure === null || connection.failedAt === null
				? null
				: { reason: connection.failure, at: connection.failedAt.toISOString() }
	};
}

function toRevokedConnectionView(connection: RevokedConnectionRow): RevokedConnectionView {
	return {
		id: connection.id,
		bridgeId: connection.bridgeId,
		role: connection.role,
		tenantId: connection.forTenantId,
		expiresAt: connection.expiresAt.toISOString(),
		revokedAt: connection.revokedAt.toISOString()
	};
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
