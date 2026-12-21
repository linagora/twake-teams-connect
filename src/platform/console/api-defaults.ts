import type { FastifyError, FastifyInstance } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { Application } from './caller.js';

// What every API of the platform for people answers by default, whichever application it is of:
// nothing it answers is kept, framed or run, a body Fastify cannot read is a bad request, any other
// failure reports itself and its answer names no message, and a path that is no route is told so.
// `name` is the application, in the log line that reports a failure.
export function registerApiDefaults(api: FastifyInstance, logger: Logger, name: Application): void {
	api.addHook('onSend', async (_request, reply) => {
		void reply.headers({
			'cache-control': 'no-store',
			'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
			'x-content-type-options': 'nosniff'
		});
	});
	api.setErrorHandler(async (error: FastifyError, request, reply) => {
		if ((error.statusCode ?? 500) < 500) {
			return reply.code(error.statusCode ?? 400).send({ error: 'bad request' });
		}
		reportError(logger, error, { requestId: request.id }, `${name} request failed`);
		return reply.code(500).send({ error: 'failed' });
	});
	api.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not found' }));
}
