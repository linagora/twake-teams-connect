import { createServer, type Server } from 'node:http';

// What came of a wait for the browser: it came back, with the query Microsoft's page gave it, or
// nobody did within the time, or the wait was ended.
export type BrowserReturn =
	| { readonly kind: 'returned'; readonly params: URLSearchParams }
	| { readonly kind: 'timeout' }
	| { readonly kind: 'aborted' };

export interface Expectation {
	// What Microsoft's page sends back with the browser: it must be the state the caller chose.
	readonly state: string;
	// The redirect URI's path: the page of the app that registered it.
	readonly path: string;
	readonly timeoutMs: number;
	// Where the browser goes once it has come back with a code, instead of the page that thanks the
	// person: the address of Microsoft's next page, for a person who signs in once for two requests of
	// the run. The next request is the caller's to wait for.
	readonly then?: string;
}

export interface CallbackServer {
	readonly port: number;
	// Waits for the browser to come back, as a sign-in or a consent page sends it.
	waitForReturn(expectation: Expectation): Promise<BrowserReturn>;
	// Ends every wait, as when a Microsoft page ended on an error page that never comes back.
	abort(): void;
	// Ends every wait, and the ones to come before they start: nobody is left to open a page.
	stopWaiting(): void;
	close(): Promise<void>;
}

interface Pending {
	readonly path: string;
	readonly then: string | null;
	readonly settle: (result: BrowserReturn) => void;
}

// The pages Microsoft sends the browser back to are on this machine: the apps' redirect URIs name
// `localhost`, and Entra ignores "the port component" of a localhost redirect URI when it matches one
// (Redirect URI best practices, updated 2026-12-18, read 2026-12-22), so that the caller takes the
// port it has free. Only the state and the path of a wait that was started are answered: any other
// request is a stranger's, and a state serves once.
export async function startCallbackServer(port: number): Promise<CallbackServer> {
	const pending = new Map<string, Pending>();
	let waiting = true;
	const abort = (): void => {
		for (const [state, entry] of pending) {
			pending.delete(state);
			entry.settle({ kind: 'aborted' });
		}
	};
	const server = createServer((request, response) => {
		const url = new URL(request.url ?? '/', 'http://localhost');
		const state = url.searchParams.get('state');
		const entry = state === null ? undefined : pending.get(state);
		if (request.method !== 'GET' || state === null || entry?.path !== url.pathname) {
			response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
			return;
		}
		pending.delete(state);
		const headers = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' };
		// A person who declined or was refused has no next page to go on to.
		if (entry.then === null || !url.searchParams.has('code')) {
			response
				.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', ...headers })
				.end('Your answer was received. You can close this page.');
		} else {
			response.writeHead(302, { location: entry.then, ...headers }).end();
		}
		entry.settle({ kind: 'returned', params: url.searchParams });
	});
	await listen(server, port);
	return {
		port,
		waitForReturn: ({ state, path, timeoutMs, then }) =>
			new Promise<BrowserReturn>((resolve) => {
				if (!waiting) {
					resolve({ kind: 'aborted' });
					return;
				}
				const timer = setTimeout(() => {
					pending.delete(state);
					resolve({ kind: 'timeout' });
				}, timeoutMs);
				pending.set(state, {
					path,
					then: then ?? null,
					settle: (result) => {
						clearTimeout(timer);
						resolve(result);
					}
				});
			}),
		abort,
		stopWaiting: () => {
			waiting = false;
			abort();
		},
		close: () =>
			new Promise<void>((resolve) => {
				server.close(() => resolve());
				server.closeAllConnections();
			})
	};
}

function listen(server: Server, port: number): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});
}
