import type { FastifyInstance } from 'fastify';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

import type { BridgeProcesses } from './bridges/processes.js';

// Forwards what comes under /bridges/<id>/ to that bridge, with the prefix taken away, as each
// organization's homeserver sends its bridge's transactions there (ADR 0009). The body goes on as
// it came, unread: the bridge checks the homeserver's token itself.
export function registerBridgeProxy(app: FastifyInstance, processes: BridgeProcesses): void {
	void app.register(async (scope) => {
		scope.removeAllContentTypeParsers();
		scope.addContentTypeParser('*', (_request, payload, done) => {
			done(null, payload);
		});
		scope.all<{ Params: { id: string } }>('/bridges/:id/*', async (request, reply) => {
			const { id } = request.params;
			const bridge = processes.find(id);
			if (bridge === null || !bridge.isRunning()) {
				return reply.code(503).send({ error: 'bridge not running' });
			}
			const path = request.url.slice(`/bridges/${id}`.length);
			reply.hijack();
			const upstream = httpRequest(
				{
					host: '127.0.0.1',
					port: bridge.ports.http,
					method: request.method,
					path: path === '' ? '/' : path,
					headers: forwardHeaders(request.headers, bridge.ports.http)
				},
				(answer) => {
					reply.raw.writeHead(answer.statusCode ?? 502, answer.headers);
					answer.pipe(reply.raw);
				}
			);
			upstream.on('error', () => {
				if (!reply.raw.headersSent) {
					reply.raw.writeHead(502, { 'content-type': 'application/json' });
				}
				reply.raw.end(JSON.stringify({ error: 'bridge did not answer' }));
			});
			const body = request.body as Readable | undefined;
			if (body === undefined || body === null) upstream.end();
			else body.pipe(upstream);
		});
	});
}

function forwardHeaders(headers: IncomingHttpHeaders, port: number): IncomingHttpHeaders {
	const { connection: _connection, ...rest } = headers;
	return { ...rest, host: `127.0.0.1:${port}` };
}
