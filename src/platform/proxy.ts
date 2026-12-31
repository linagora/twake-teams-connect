import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { Readable } from 'node:stream';

import { CATALOGUES } from '../i18n/catalogue.js';
import type { Language } from '../i18n/languages.js';
import type { Logger } from '../infra/logger.js';
import { makePage, readLanguage, sendPage, type Page } from '../infra/pages.js';
import { makeBrowserAnswerShaper, relayAnswer, type ShapeAnswer } from './bridge-answers.js';
import type { BridgeProcesses } from './bridges/processes.js';
import { findStateBridgeId } from './bridges/sign-ins.js';
import type { ConsoleRoutes } from './console/index.js';

// A bridge's public paths, under its public address: its sign-in URLs, its file URLs, and Graph's
// change notifications and lifecycle events. Its own sign-in callback is not one of them, since
// the platform serves one for every bridge; the homeserver's transactions, the probes and the
// metrics stay on the internal listener. A sign-in URL holds a token of 256 random bits, as 43
// characters of base64url (makeRandomToken): asking for exactly that leaves out any other name,
// the callback's too under an encoding that the bridge's router reads as its name.
const PUBLIC_PATHS = [
	/^\/signin\/[A-Za-z0-9_-]{43}$/,
	/^\/files(\/|$)/,
	/^\/graph\/(notifications|lifecycle)$/
];

// A request the bridge answers nothing to for so long goes no further.
const IDLE_TIMEOUT_MS = 60_000;

function describeUnknownCallback(language: Language): Page {
	return makePage(language, 404, CATALOGUES[language].platform.unknownCallback);
}

function describeBridgeUnavailable(language: Language): Page {
	return makePage(language, 503, CATALOGUES[language].platform.bridgeUnavailable);
}

// Forwards what comes under /bridges/<id>/ to that bridge, with the prefix taken away, as each
// organization's homeserver sends its bridge's transactions there (ADR 0009), and its metrics,
// under /bridges/<id>/metrics, to the port they have apart. The body goes on as it came, unread:
// the bridge checks the homeserver's token itself.
export function registerBridgeProxy(app: FastifyInstance, processes: BridgeProcesses): void {
	void app.register(async (scope) => {
		passBodiesOn(scope);
		scope.all('/bridges/*', async (request, reply) => {
			const target = splitBridgePath(request.url);
			const bridge = target === null ? null : processes.find(target.bridgeId);
			if (target === null || bridge === null || !bridge.isRunning()) {
				return reply.code(503).send({ error: 'bridge not running' });
			}
			const [pathname] = target.path.split('?');
			const port = pathname === '/metrics' ? bridge.ports.metrics : bridge.ports.http;
			forward(request, reply, port, target.path, relayAnswer);
		});
	});
}

export interface PublicRoutesOptions {
	// Whether the bridges play Teams with the simulator, whose sign-in page a browser reaches on
	// loopback.
	readonly simulatesTeams: boolean;
}

// The public listener: each bridge's public paths under /bridges/<id>/, with the prefix taken away,
// and one sign-in callback for every bridge, which goes on to the bridge whose id starts its state,
// and the console under /console, when the platform runs it. Anything else is not found. A browser
// that reaches a bridge that does not run, as while it starts again, gets a page that asks to come
// back. What a bridge answers goes to the browser as the platform shapes it (bridge-answers.ts):
// the bridge's pages share the origin of the console.
export function registerPublicRoutes(
	app: FastifyInstance,
	processes: BridgeProcesses,
	logger: Logger,
	consoleRoutes: ConsoleRoutes | null,
	options: PublicRoutesOptions
): void {
	consoleRoutes?.register(app);
	void app.register(async (scope) => {
		passBodiesOn(scope);
		scope.all('/bridges/*', async (request, reply) => {
			const target = splitPublicPath(request.url);
			if (target === null) return reply.code(404).send({ error: 'not found' });
			const bridge = processes.find(target.bridgeId);
			if (bridge === null || !bridge.isRunning()) {
				return request.method === 'GET'
					? sendPage(reply, describeBridgeUnavailable(readLanguage(request)))
					: reply.code(503).send({ error: 'bridge not running' });
			}
			forward(
				request,
				reply,
				bridge.ports.http,
				target.path,
				makeBrowserAnswerShaper(bridge.ports, options.simulatesTeams)
			);
		});
		scope.get('/signin/callback', async (request, reply) => {
			const query = new URL(request.url, 'http://platform').search;
			const bridgeId = findStateBridgeId(new URLSearchParams(query).get('state') ?? '');
			if (bridgeId === null) {
				logger.warn({ requestId: request.id }, 'sign-in callback without a bridge');
				return sendPage(reply, describeUnknownCallback(readLanguage(request)));
			}
			const bridge = processes.find(bridgeId);
			if (bridge === null || !bridge.isRunning()) {
				logger.warn(
					{ requestId: request.id, bridge: bridgeId },
					'sign-in callback of a bridge that does not run'
				);
				return sendPage(reply, describeBridgeUnavailable(readLanguage(request)));
			}
			forward(
				request,
				reply,
				bridge.ports.http,
				`/signin/callback${query}`,
				makeBrowserAnswerShaper(bridge.ports, options.simulatesTeams)
			);
		});
	});
}

interface BridgePath {
	readonly bridgeId: string;
	// The path under the bridge's address, its query included.
	readonly path: string;
}

// The bridge and the path under it of a request's URL, as it came.
function splitBridgePath(url: string): BridgePath | null {
	const match = /^\/bridges\/([^/?#]+)(.*)$/.exec(url);
	if (match === null) return null;
	const [, bridgeId = '', path = ''] = match;
	return { bridgeId, path: path === '' || path.startsWith('?') ? `/${path}` : path };
}

// The bridge and the public path under it, once a URL resolved the request's dot segments, so that
// none leaves the public paths, or null for any other path, or a URL that does not read.
function splitPublicPath(url: string): BridgePath | null {
	let resolved: URL;
	try {
		resolved = new URL(url, 'http://platform');
	} catch {
		return null;
	}
	const target = splitBridgePath(`${resolved.pathname}${resolved.search}`);
	if (target === null) return null;
	const [pathname = ''] = target.path.split('?');
	return PUBLIC_PATHS.some((path) => path.test(pathname)) ? target : null;
}

// The bodies go on as they came, unread.
function passBodiesOn(scope: FastifyInstance): void {
	scope.removeAllContentTypeParsers();
	scope.addContentTypeParser('*', (_request, payload, done) => {
		done(null, payload);
	});
}

// Forwards the request to a port of a bridge, on loopback, and gives the client the answer that
// `shapeAnswer` makes of the bridge's.
function forward(
	request: FastifyRequest,
	reply: FastifyReply,
	port: number,
	path: string,
	shapeAnswer: ShapeAnswer
): void {
	reply.hijack();
	const upstream = httpRequest(
		{
			host: '127.0.0.1',
			port,
			method: request.method,
			path,
			headers: forwardHeaders(request.headers, port),
			timeout: IDLE_TIMEOUT_MS
		},
		(answer) => {
			const head = shapeAnswer(answer);
			if (head === null) {
				upstream.destroy();
				answerBadGateway(reply);
				return;
			}
			reply.raw.writeHead(head.status, head.headers);
			answer.pipe(reply.raw);
		}
	);
	upstream.on('timeout', () => upstream.destroy(new Error('The bridge did not answer in time')));
	upstream.on('error', () => {
		// A client that has its whole answer, a refusal included, gets no other.
		if (reply.raw.writableEnded) return;
		// An answer begun cannot turn into another: the client sees it cut.
		if (reply.raw.headersSent) {
			reply.raw.destroy();
			return;
		}
		answerBadGateway(reply);
	});
	// A client that goes away before its answer ends asks the bridge for nothing more.
	reply.raw.on('close', () => {
		if (!reply.raw.writableFinished) upstream.destroy();
	});
	const body = request.body as Readable | undefined;
	if (body === undefined || body === null) upstream.end();
	else body.pipe(upstream);
}

function answerBadGateway(reply: FastifyReply): void {
	reply.raw.writeHead(502, { 'content-type': 'application/json' });
	reply.raw.end(JSON.stringify({ error: 'bridge did not answer' }));
}

function forwardHeaders(headers: IncomingHttpHeaders, port: number): IncomingHttpHeaders {
	const { connection: _connection, ...rest } = headers;
	return { ...rest, host: `127.0.0.1:${port}` };
}
