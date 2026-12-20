import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, readFile, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	FIXTURE_FAVICON_PATH,
	FIXTURE_SCRIPT,
	FIXTURE_SCRIPT_PATH,
	makeFixtureConsole
} from './harness/console-fixture.js';
import { startFakeSso, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { waitUntil } from './harness/wait.js';

interface Page {
	readonly status: number;
	readonly headers: Headers;
	readonly text: string;
}

async function get(url: string): Promise<Page> {
	const answer = await fetch(url, { redirect: 'manual' });
	return { status: answer.status, headers: answer.headers, text: await answer.text() };
}

// A path as it is written, which fetch would resolve first.
function sendRawGet(baseUrl: string, path: string): Promise<number> {
	const { hostname, port } = new URL(baseUrl);
	return new Promise((resolve, reject) => {
		const sent = httpRequest({ host: hostname, port, path, method: 'GET' }, (answer) => {
			answer.resume();
			resolve(answer.statusCode ?? 0);
		});
		sent.on('error', reject);
		sent.end();
	});
}

function readNonce(headers: Headers): string {
	const nonce = /style-src [^;]*'nonce-([^']+)'/.exec(
		headers.get('content-security-policy') ?? ''
	)?.[1];
	if (nonce === undefined) throw new Error('The page has no nonce for its styles');
	return nonce;
}

const runFile = promisify(execFile);

async function answers(url: string): Promise<boolean> {
	return get(url).then(
		() => true,
		() => false
	);
}

// Opens the pipe without waiting for a reader, which the platform is when it waits for its page.
async function deliverPage(pagePath: string, page: Buffer): Promise<void> {
	const pipe = await open(pagePath, constants.O_WRONLY | constants.O_NONBLOCK);
	try {
		await pipe.writeFile(page);
	} finally {
		await pipe.close();
	}
}

describe("the pages of the platform's console", () => {
	let sso: FakeSso;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	beforeAll(async () => {
		sso = await startFakeSso();
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: ['ada.admin@linagora.test'] }
		});
	}, 120_000);

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('serves the console under /console/ with framing forbidden and a strict content security policy', async () => {
		const page = await get(`${platform.publicUrl}/console/`);

		expect(page.status).toBe(200);
		expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
		expect(page.headers.get('x-frame-options')).toBe('DENY');
		expect(page.headers.get('x-content-type-options')).toBe('nosniff');
		expect(page.headers.get('referrer-policy')).toBe('no-referrer');
		expect(page.headers.get('cache-control')).toBe('no-store');
		const policy = page.headers.get('content-security-policy') ?? '';
		const directives = Object.fromEntries(
			policy.split(';').map((directive) => {
				const [name = '', ...sources] = directive.trim().split(/\s+/);
				return [name, sources];
			})
		);
		expect(directives).toMatchObject({
			'default-src': ["'none'"],
			'frame-ancestors': ["'none'"],
			'script-src': ["'self'"],
			// The sign-in talks to the SSO from the browser, and to nothing else but the platform.
			'connect-src': ["'self'", sso.issuer],
			'object-src': ["'none'"],
			'base-uri': ["'none'"],
			'form-action': ["'none'"]
		});
		expect(policy).not.toMatch(/unsafe-|\*/);
		// Each page carries a nonce of its own, which the console's styles carry too.
		const nonce = readNonce(page.headers);
		expect(page.text).toContain(`content="${nonce}"`);
		expect(page.text).not.toContain('__CSP_NONCE__');
		expect(readNonce((await get(`${platform.publicUrl}/console/`)).headers)).not.toBe(nonce);
	});

	it("serves the console's page for the routes it handles itself, such as the sign-in's callback", async () => {
		const callback = await get(`${platform.publicUrl}/console/callback?code=a-code&state=a-state`);
		const section = await get(`${platform.publicUrl}/console/organizations/org-north`);
		// An organization's domain ends a path as a file's extension does.
		const domain = await get(`${platform.publicUrl}/console/organizations/acme.org`);

		for (const page of [callback, section, domain]) {
			expect(page.status).toBe(200);
			expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
			expect(page.text).toContain(`content="${readNonce(page.headers)}"`);
			expect(page.headers.get('x-frame-options')).toBe('DENY');
		}
	});

	it('sends /console to /console/', async () => {
		const answer = await get(`${platform.publicUrl}/console`);

		expect(answer.status).toBe(308);
		expect(answer.headers.get('location')).toBe('/console/');
	});

	it("serves the console's files as they are, the hashed ones for a year", async () => {
		const script = await get(`${platform.publicUrl}/console/${FIXTURE_SCRIPT_PATH}`);
		const favicon = await get(`${platform.publicUrl}/console/${FIXTURE_FAVICON_PATH}`);

		expect(script.status).toBe(200);
		expect(script.text).toBe(FIXTURE_SCRIPT);
		expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
		expect(script.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
		expect(script.headers.get('x-content-type-options')).toBe('nosniff');
		expect(script.headers.get('x-frame-options')).toBe('DENY');
		expect(favicon.status).toBe(200);
		expect(favicon.headers.get('content-type')).toBe('image/svg+xml');
		expect(favicon.headers.get('cache-control')).toBe('no-cache');
	});

	it('answers 404 for a file it does not have, as for a path that leaves the console for one', async () => {
		const missing = await get(`${platform.publicUrl}/console/static/js/missing.js`);
		// Paths as they are written, which fetch would resolve first: the platform reads no file by a
		// request's path, so that none outside the console's directory is out of reach.
		const statuses = await Promise.all(
			[
				'/console/../package.json',
				'/console/static/..%2f..%2fpackage.json',
				'/console/%2e%2e/%2e%2e/package.json',
				'/consolex/',
				'/console.js'
			].map((path) => sendRawGet(platform.publicUrl, path))
		);

		expect(missing.status).toBe(404);
		expect(missing.text).not.toContain('<html');
		expect(statuses).toEqual([404, 404, 404, 404, 404]);
	});

	it("tells the browser where the SSO and the console's clients are, and no secret", async () => {
		const settings = await get(`${platform.publicUrl}/console/env.js`);

		expect(settings.status).toBe(200);
		expect(settings.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
		expect(settings.headers.get('cache-control')).toBe('no-store');
		expect(settings.text).toContain(`window.SSO_BASE_URL = ${JSON.stringify(sso.issuer)};`);
		expect(settings.text).toContain('window.SSO_CLIENT_ID = "teams-connect-console";');
		expect(settings.text).toContain('window.SSO_SCOPE = "openid email profile";');
		expect(settings.text).toContain(
			`window.SSO_REDIRECT_URI = ${JSON.stringify(`${platform.publicUrl}/console/callback`)};`
		);
		expect(settings.text).toContain(
			`window.SSO_POST_LOGOUT_REDIRECT = ${JSON.stringify(`${platform.publicUrl}/console/`)};`
		);
		for (const secret of [sso.platformClientSecret, platform.adminToken]) {
			expect(settings.text).not.toContain(secret);
		}
	});

	it("answers an unknown path of the console's API in JSON, not with a page", async () => {
		const answer = await get(`${platform.publicUrl}/console/api/no-such-route`);

		expect(answer.status).toBe(404);
		expect(answer.headers.get('content-type')).toContain('application/json');
	});

	it('serves nothing of the console on the internal listener, and nothing of the admin API on the public one', async () => {
		const answers = await Promise.all([
			get(`${platform.internalUrl}/console/`),
			get(`${platform.internalUrl}/console/env.js`),
			get(`${platform.internalUrl}/console/api/me`),
			get(`${platform.publicUrl}/api/bridges`),
			get(`${platform.publicUrl}/console/api/bridges`)
		]);

		expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404, 404]);
	});

	describe('without the SSO', () => {
		let withoutConsole: RunningPlatform;

		beforeAll(async () => {
			withoutConsole = await startPlatform(inject('postgresAdminUrl'), workplace);
		}, 120_000);

		afterAll(async () => {
			expect((await withoutConsole?.stop()) ?? []).toEqual([]);
		});

		it('serves no console at all', async () => {
			const answers = await Promise.all(
				['/console/', '/console/env.js', '/console/callback', '/console/api/me'].map((path) =>
					get(`${withoutConsole.publicUrl}${path}`)
				)
			);

			expect(answers.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
		});
	});

	it('stops at startup when it finds no built console to serve', async () => {
		await expect(
			startPlatform(inject('postgresAdminUrl'), workplace, {
				console: { sso, platformAdmins: [], directory: '/no/such/console' }
			})
		).rejects.toThrow(/no built console/);
	}, 120_000);

	it('reports itself ready only once its public listener accepts connections', async () => {
		// The platform reads the console's page before its public listener starts, and a probe that says
		// it is ready sooner sends the people of a deployment to a port nobody listens on. A pipe in the
		// page's place, which nobody writes to yet, holds the platform there for as long as the test
		// wants, with no wait to time.
		const directory = await makeFixtureConsole();
		const pagePath = join(directory, 'index.html');
		const page = await readFile(pagePath);
		await rm(pagePath);
		await runFile('mkfifo', [pagePath]);
		const heldSso = await startFakeSso();
		let held: RunningPlatform | undefined;
		let stopFailures: readonly string[];
		try {
			held = await startPlatform(inject('postgresAdminUrl'), workplace, {
				waitUntilReady: false,
				console: { sso: heldSso, platformAdmins: [], directory }
			});
			const readyUrl = `${held.internalUrl}/health/ready`;
			await waitUntil(() => answers(readyUrl), 'the internal listener to answer');

			const whileHeld = await get(readyUrl);
			expect(whileHeld.status).toBe(503);
			expect(JSON.parse(whileHeld.text)).toEqual({ ready: false, failing: ['publicListener'] });
			expect(await answers(`${held.publicUrl}/console/`)).toBe(false);

			await deliverPage(pagePath, page);
			await waitUntil(async () => (await get(readyUrl)).status === 200, 'the platform to be ready');
			expect((await get(`${held.publicUrl}/console/`)).status).toBe(200);
		} finally {
			// Whatever came of the test, the platform reads its page and stops.
			await deliverPage(pagePath, page).catch(() => undefined);
			stopFailures = (await held?.stop()) ?? [];
			await heldSso.close();
		}
		expect(stopFailures).toEqual([]);
	}, 120_000);
});
