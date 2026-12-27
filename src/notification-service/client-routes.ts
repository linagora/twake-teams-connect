import type { FastifyError, FastifyInstance } from 'fastify';

// How long a browser may keep the answer to its preflight.
const PREFLIGHT_MAX_AGE_SECONDS = 600;

export interface ClientRoutesOptions {
	readonly path: string;
	// The methods the routes take, which the preflight allows.
	readonly methods: readonly 'POST'[];
	// The Twake Chat web client's origin, the only one the routes answer.
	readonly twakeChatOrigin: string;
	// A call refused before the route reads it: from another origin, or with a body Fastify cannot
	// read, too long, not JSON or of another type.
	readonly onRefused: (requestId: string) => void;
	readonly onFailed: (requestId: string, error: unknown) => void;
}

// Registers what the Twake Chat web client's pages call at one path of the service. A refusal says
// nothing but its status, and no answer is ever cached, since some hold a secret.
export function registerClientRoutes(
	app: FastifyInstance,
	options: ClientRoutesOptions,
	registerRoutes: (scope: FastifyInstance) => void
): void {
	const { path, methods, twakeChatOrigin, onRefused, onFailed } = options;
	// A scope of its own keeps its origin check and its error handler off the probes. Fastify loads
	// it when the server starts listening.
	void app.register(async (scope) => {
		scope.addHook('onRequest', async (request, reply) => {
			reply.header('cache-control', 'no-store');
			if (request.headers.origin !== twakeChatOrigin) {
				if (request.method !== 'OPTIONS') onRefused(request.id);
				return reply.code(403).send();
			}
			reply.header('access-control-allow-origin', twakeChatOrigin).header('vary', 'origin');
			return undefined;
		});
		scope.setErrorHandler(async (error: FastifyError, request, reply) => {
			if ((error.statusCode ?? 500) >= 500) {
				onFailed(request.id, error);
				return reply.code(503).send();
			}
			onRefused(request.id);
			return reply.code(400).send();
		});
		scope.options(path, async (_request, reply) =>
			reply
				.code(204)
				.header('access-control-allow-methods', methods.join(', '))
				.header('access-control-allow-headers', 'content-type')
				.header('access-control-max-age', String(PREFLIGHT_MAX_AGE_SECONDS))
				.send()
		);
		registerRoutes(scope);
	});
}
