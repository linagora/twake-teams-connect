import { describe, expect, it } from 'vitest';

import { startCallbackServer } from './harness/sign-in-callback.js';
import { findFreePort } from './harness/service-process.js';

// The page that Microsoft's sign-in sends the browser back to, which a contract run waits for.
describe("the sign-in's callback page", () => {
	async function start(): Promise<{
		readonly port: number;
		readonly close: () => Promise<void>;
		readonly server: Awaited<ReturnType<typeof startCallbackServer>>;
	}> {
		const port = await findFreePort();
		const server = await startCallbackServer(port);
		return { port, server, close: () => server.close() };
	}

	it('answers the browser that comes back with the state it waits for, and hands the query to the wait', async () => {
		const { port, server, close } = await start();
		try {
			const waiting = server.waitForReturn({ state: 'one', path: '/back', timeoutMs: 5_000 });

			const page = await fetch(`http://127.0.0.1:${port}/back?state=one&code=abc`);

			expect(page.status).toBe(200);
			const answer = await waiting;
			expect(answer.kind).toBe('returned');
			if (answer.kind === 'returned') {
				expect(answer.params.get('code')).toBe('abc');
			}
		} finally {
			await close();
		}
	});

	it('sends the browser on to the next page of a person who signs in once for two requests, and still hands the first query to its wait', async () => {
		const { port, server, close } = await start();
		try {
			const waiting = server.waitForReturn({
				state: 'first',
				path: '/back',
				timeoutMs: 5_000,
				then: 'http://127.0.0.1:1/the-next-page?state=second'
			});

			const page = await fetch(`http://127.0.0.1:${port}/back?state=first&code=abc`, {
				redirect: 'manual'
			});

			expect(page.status).toBe(302);
			expect(page.headers.get('location')).toBe('http://127.0.0.1:1/the-next-page?state=second');
			expect(page.headers.get('cache-control')).toBe('no-store');
			expect(page.headers.get('referrer-policy')).toBe('no-referrer');
			const answer = await waiting;
			expect(answer.kind === 'returned' && answer.params.get('code')).toBe('abc');
		} finally {
			await close();
		}
	});

	it('thanks a person who comes back with an error, who has no next page to go on to', async () => {
		const { port, server, close } = await start();
		try {
			const waiting = server.waitForReturn({
				state: 'first',
				path: '/back',
				timeoutMs: 5_000,
				then: 'http://127.0.0.1:1/the-next-page'
			});

			const page = await fetch(`http://127.0.0.1:${port}/back?state=first&error=access_denied`, {
				redirect: 'manual'
			});

			expect(page.status).toBe(200);
			const answer = await waiting;
			expect(answer.kind === 'returned' && answer.params.get('error')).toBe('access_denied');
		} finally {
			await close();
		}
	});

	it("answers a stranger's request, a state that nobody waits for and a state that served already with a 404", async () => {
		const { port, server, close } = await start();
		try {
			const waiting = server.waitForReturn({ state: 'one', path: '/back', timeoutMs: 5_000 });

			const stranger = await fetch(`http://127.0.0.1:${port}/back?state=other`);
			const wrongPath = await fetch(`http://127.0.0.1:${port}/elsewhere?state=one`);
			const first = await fetch(`http://127.0.0.1:${port}/back?state=one`);
			await waiting;
			const again = await fetch(`http://127.0.0.1:${port}/back?state=one`);

			expect(stranger.status).toBe(404);
			expect(wrongPath.status).toBe(404);
			expect(first.status).toBe(200);
			expect(again.status).toBe(404);
		} finally {
			await close();
		}
	});

	it('ends a wait that nobody answers at its time, and the waits that come after the end of waiting', async () => {
		const { server, close } = await start();
		try {
			const timedOut = await server.waitForReturn({ state: 'late', path: '/back', timeoutMs: 20 });
			server.stopWaiting();
			const afterwards = await server.waitForReturn({
				state: 'later',
				path: '/back',
				timeoutMs: 5_000
			});

			expect(timedOut).toEqual({ kind: 'timeout' });
			expect(afterwards).toEqual({ kind: 'aborted' });
		} finally {
			await close();
		}
	});
});
