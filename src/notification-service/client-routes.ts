import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

// How long a browser may keep the answer to its preflight.
const PREFLIGHT_MAX_AGE_SECONDS = 600;
// A Microsoft token, the longest thing a page sends, holds a few kilobytes at most.
const BODY_LIMIT_BYTES = 16 * 1_024;

// What a page of the Twake Chat web client may ask at a path, by a method.
export interface ClientRoute {
	readonly method: 'POST' | 'DELETE';
	readonly handle: (request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply>;
	// A call refused before the route reads it: from another origin, or with a body Fastify cannot
	// read, too long, not JSON or of another type.
	readonly onRefused: (requestId: string) => void;
	readonly onFailed: (requestId: string, error: unknown) => void;
}

export interface ClientRoutesOptions {
	readonly path: string;
	// The Twake Chat web client's origin, the only one the routes answer.
	readonly twakeChatOrigin: string;
	readonly routes: readonly ClientRoute[];
}

// Registers what the Twake Chat web client's pages call at one path of the service. A refusal says
// nothing but its status, and no answer is ever cached, since some hold a secret.
export function registerClientRoutes(
	app: FastifyInstance,
	{ path, twakeChatOrigin, routes }: ClientRoutesOptions
): void {
	// The route a request is for: none for a preflight.
	const findRoute = (request: FastifyRequest): ClientRoute | undefined =>
		routes.find(({ method }) => method === request.method);
	// A scope of its own keeps its origin check and its error handler off the probes. Fastify loads
	// it when the server starts listening.
	void app.register(async (scope) => {
		scope.addHook('onRequest', async (request, reply) => {
			reply.header('cache-control', 'no-store');
			if (request.headers.origin !== twakeChatOrigin) {
				findRoute(request)?.onRefused(request.id);
				return reply.code(403).send();
			}
			reply.header('access-control-allow-origin', twakeChatOrigin).header('vary', 'origin');
			return undefined;
		});
		scope.setErrorHandler(async (error: FastifyError, request, reply) => {
			if ((error.statusCode ?? 500) >= 500) {
				findRoute(request)?.onFailed(request.id, error);
				return reply.code(503).send();
			}
			findRoute(request)?.onRefused(request.id);
			return reply.code(400).send();
		});
		scope.options(path, async (_request, reply) =>
			reply
				.code(204)
				.header('access-control-allow-methods', routes.map(({ method }) => method).join(', '))
				.header('access-control-allow-headers', 'content-type')
				.header('access-control-max-age', String(PREFLIGHT_MAX_AGE_SECONDS))
				.send()
		);
		routes.forEach(({ method, handle }) => {
			scope.route({ method, url: path, bodyLimit: BODY_LIMIT_BYTES, handler: handle });
		});
	});
}
