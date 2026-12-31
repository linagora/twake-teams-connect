import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { makeRandomToken } from '../src/infra/crypto.js';
import { makeServer } from '../src/infra/http.js';
import { makeLogger, PLATFORM_SERVICE_NAME } from '../src/infra/logger.js';
import { renderDocument } from '../src/infra/pages.js';
import type { BridgeProcess, BridgeProcesses } from '../src/platform/bridges/processes.js';
import { registerPublicRoutes } from '../src/platform/proxy.js';
import { makePagePolicy } from './harness/page-look.js';

// What the platform's public listener lets a bridge's answer carry to a browser or to Graph. A bridge
// runs as a child of the platform and its pages share the origin of the console, so a bridge that
// misbehaves must not get its script, its cookie or its policy to a browser. No Docker: a small server
// plays the bridge.

const BRIDGE_ID = '0123456789ab';
// A sign-in URL's token: 256 random bits, as base64url.
const TOKEN = 'A'.repeat(43);
const MICROSOFT_SIGN_IN =
	'https://login.microsoftonline.com/tenant/oauth2/v2.0/authorize?client_id=x';
const FILE_POLICY =
	"sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'";

// Headers that a bridge could set to turn its answer against the origin it is served on, which the
// platform passes on in no case.
const DROPPED_HEADERS = {
	'set-cookie': ['session=planted; Path=/'],
	'cross-origin-opener-policy': 'unsafe-none',
	'cross-origin-resource-policy': 'cross-origin',
	'strict-transport-security': 'max-age=0',
	'access-control-allow-origin': '*',
	'access-control-allow-credentials': 'true',
	'service-worker-allowed': '/',
	'clear-site-data': '"storage"',
	refresh: '0; url=https://elsewhere.example/',
	link: '<https://elsewhere.example/>; rel=preload'
};
// Headers that the platform sets itself, whatever a bridge says of them.
const OVERRIDDEN_HEADERS = {
	'content-security-policy': "default-src *; script-src 'unsafe-inline'",
	'cache-control': 'public, max-age=31536000',
	'referrer-policy': 'unsafe-url',
	'x-content-type-options': 'sniff',
	'x-frame-options': 'ALLOWALL'
};
const HOSTILE_HEADERS = { ...DROPPED_HEADERS, ...OVERRIDDEN_HEADERS };

type BridgeAnswer = (request: IncomingMessage, response: ServerResponse) => void;

describe("the platform's public listener, for what a bridge's answer carries to a browser", () => {
	const closers: (() => Promise<void>)[] = [];

	afterEach(async () => {
		for (const close of closers.splice(0)) await close();
	});

	const startBridge = async (answer: BridgeAnswer): Promise<number> => {
		const server = createServer(answer);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		closers.push(() => closeServer(server));
		return (server.address() as AddressInfo).port;
	};

	// The public listener of a platform that runs one bridge, on the port the bridge listens on, and the
	// address of that bridge on it.
	const startPublicListener = async (
		bridgePort: number,
		simulatesTeams = false
	): Promise<string> => {
		const bridge: BridgeProcess = {
			ports: { http: bridgePort, metrics: bridgePort, simulator: bridgePort },
			isRunning: () => true,
			waitUntilReady: async () => 'ready',
			stop: async () => undefined
		};
		const processes: BridgeProcesses = {
			start: async () => bridge,
			find: (bridgeId) => (bridgeId === BRIDGE_ID ? bridge : null),
			list: () => new Map([[BRIDGE_ID, bridge]]),
			getStatus: () => ({ running: true, exitsInRow: 0, failing: false }),
			stopAll: async () => undefined
		};
		const app = makeServer();
		registerPublicRoutes(app, processes, makeLogger(PLATFORM_SERVICE_NAME, 'silent'), null, {
			simulatesTeams
		});
		closers.push(() => app.close());
		await app.listen({ host: '127.0.0.1', port: 0 });
		return `http://127.0.0.1:${(app.server.address() as AddressInfo).port}/bridges/${BRIDGE_ID}`;
	};

	it('puts a page of a bridge under a sandbox of its own, whatever policy, script or cookie the bridge sent with it', async () => {
		const page = renderDocument('en', 'A page', ['<script>takeTheConsole()</script>']);
		const port = await startBridge((_request, response) => {
			response.writeHead(200, {
				...HOSTILE_HEADERS,
				'content-type': 'text/html; charset=utf-8',
				'content-language': 'en',
				vary: 'accept-language',
				location: 'https://elsewhere.example/'
			});
			response.end(page);
		});
		const bridgeUrl = await startPublicListener(port);

		const answer = await fetch(`${bridgeUrl}/signin/${TOKEN}`);

		expect(answer.status).toBe(200);
		expect(await answer.text()).toBe(page);
		expect(answer.headers.getSetCookie()).toEqual([]);
		for (const name of [...Object.keys(DROPPED_HEADERS), 'location']) {
			expect(answer.headers.has(name), name).toBe(false);
		}
		expect({
			type: answer.headers.get('content-type'),
			language: answer.headers.get('content-language'),
			vary: answer.headers.get('vary'),
			policy: answer.headers.get('content-security-policy'),
			cache: answer.headers.get('cache-control'),
			referrer: answer.headers.get('referrer-policy'),
			noSniff: answer.headers.get('x-content-type-options'),
			frames: answer.headers.get('x-frame-options')
		}).toEqual({
			type: 'text/html; charset=utf-8',
			language: 'en',
			vary: 'accept-language',
			policy: `sandbox; ${makePagePolicy(page)}`,
			cache: 'no-store',
			referrer: 'no-referrer',
			noSniff: 'nosniff',
			frames: 'DENY'
		});
	});

	it('shows a file of a bridge under the policy of a file, with the name and the size the bridge gave it', async () => {
		const port = await startBridge((_request, response) => {
			response.writeHead(200, {
				...HOSTILE_HEADERS,
				'content-type': 'image/png',
				'content-length': '4',
				'content-disposition': 'inline; filename="photo.png"'
			});
			response.end(Buffer.from([1, 2, 3, 4]));
		});
		const bridgeUrl = await startPublicListener(port);

		const answer = await fetch(`${bridgeUrl}/files/${'B'.repeat(43)}`);

		expect(answer.status).toBe(200);
		expect([...new Uint8Array(await answer.arrayBuffer())]).toEqual([1, 2, 3, 4]);
		expect(answer.headers.getSetCookie()).toEqual([]);
		for (const name of Object.keys(DROPPED_HEADERS)) {
			expect(answer.headers.has(name), name).toBe(false);
		}
		expect({
			type: answer.headers.get('content-type'),
			length: answer.headers.get('content-length'),
			disposition: answer.headers.get('content-disposition'),
			policy: answer.headers.get('content-security-policy'),
			cache: answer.headers.get('cache-control'),
			referrer: answer.headers.get('referrer-policy'),
			noSniff: answer.headers.get('x-content-type-options'),
			frames: answer.headers.get('x-frame-options')
		}).toEqual({
			type: 'image/png',
			length: '4',
			disposition: 'inline; filename="photo.png"',
			policy: FILE_POLICY,
			cache: 'no-store',
			referrer: 'no-referrer',
			noSniff: 'nosniff',
			frames: null
		});
	});

	it("gives Graph's validation token back as plain text under a policy of the platform's own", async () => {
		const port = await startBridge((_request, response) => {
			response.writeHead(200, { ...HOSTILE_HEADERS, 'content-type': 'text/plain' });
			response.end('the-token');
		});
		const bridgeUrl = await startPublicListener(port);

		const validation = await fetch(`${bridgeUrl}/graph/notifications?validationToken=the-token`, {
			method: 'POST'
		});

		expect(validation.status).toBe(200);
		expect(await validation.text()).toBe('the-token');
		expect(validation.headers.get('content-type')).toBe('text/plain');
		expect(validation.headers.get('content-security-policy')).toBe(FILE_POLICY);
		expect(validation.headers.getSetCookie()).toEqual([]);
	});

	it('sends a browser on to the sign-in of Microsoft that a bridge asks for, and to nowhere else', async () => {
		const target = { location: MICROSOFT_SIGN_IN };
		const port = await startBridge((_request, response) => {
			response.writeHead(302, { ...HOSTILE_HEADERS, location: target.location });
			response.end();
		});
		const bridgeUrl = await startPublicListener(port);
		const visit = async (
			location: string
		): Promise<{ readonly status: number; readonly location: string | null }> => {
			target.location = location;
			const answer = await fetch(`${bridgeUrl}/signin/${TOKEN}`, { redirect: 'manual' });
			await answer.arrayBuffer();
			return { status: answer.status, location: answer.headers.get('location') };
		};

		expect(await visit(MICROSOFT_SIGN_IN)).toEqual({ status: 302, location: MICROSOFT_SIGN_IN });
		for (const elsewhere of [
			'https://elsewhere.example/',
			'https://login.microsoftonline.com.elsewhere.example/',
			'https://login.microsoftonline.com@elsewhere.example/',
			'http://login.microsoftonline.com/',
			'//elsewhere.example/',
			'/console/',
			'javascript:takeTheConsole()'
		]) {
			expect(await visit(elsewhere), elsewhere).toEqual({ status: 502, location: null });
		}
	});

	it("sends a browser to the simulator's sign-in page of the bridge only when the bridges play Teams with it", async () => {
		const target = { location: '' };
		const port = await startBridge((_request, response) => {
			response.writeHead(302, { location: target.location });
			response.end();
		});
		target.location = `http://127.0.0.1:${String(port)}/tenant/authorize`;
		const simulated = await startPublicListener(port, true);
		const real = await startPublicListener(port, false);

		const simulatedAnswer = await fetch(`${simulated}/signin/${TOKEN}`, { redirect: 'manual' });
		const realAnswer = await fetch(`${real}/signin/${TOKEN}`, { redirect: 'manual' });

		expect(simulatedAnswer.status).toBe(302);
		expect(simulatedAnswer.headers.get('location')).toBe(target.location);
		expect(realAnswer.status).toBe(502);
	});

	it("asks a bridge for a sign-in URL by its token alone, 43 characters of base64url, so that no other spelling of a path reaches the bridge's own callback", async () => {
		const asked: string[] = [];
		const port = await startBridge((request, response) => {
			asked.push(request.url ?? '');
			response.writeHead(200, { 'content-type': 'text/plain' });
			response.end('the bridge');
		});
		const bridgeUrl = await startPublicListener(port);
		const refused = [
			// The bridge's own callback, which the platform serves for every bridge, as it is written and
			// as a path can spell it.
			'/signin/callback?state=x',
			'/signin/%63allback?state=x',
			'/signin/%43allback?state=x',
			// A token of another length or alphabet.
			`/signin/${'A'.repeat(42)}`,
			`/signin/${'A'.repeat(44)}`,
			`/signin/${'A'.repeat(42)}%41`,
			`/signin/${'A'.repeat(42)}.`,
			`/signin/${'A'.repeat(42)}~`,
			`/signin/${'A'.repeat(43)}/`
		];

		const statuses: number[] = [];
		for (const path of refused) statuses.push((await fetch(`${bridgeUrl}${path}`)).status);
		// A token as the bridge makes them.
		const made = makeRandomToken();
		const served = await fetch(`${bridgeUrl}/signin/${made}?from=mail`);

		expect(statuses).toEqual(refused.map(() => 404));
		expect(served.status).toBe(200);
		expect(asked).toEqual([`/signin/${made}?from=mail`]);
	});
});

function closeServer(server: Server): Promise<void> {
	return new Promise((resolve) => {
		server.closeAllConnections();
		server.close(() => resolve());
	});
}
