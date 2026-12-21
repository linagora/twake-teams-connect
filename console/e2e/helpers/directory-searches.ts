import type { Page, Request } from '@playwright/test';

import { DIRECTORY_SEARCH } from './allowlist-answers';

// What a journey reads of the searches that the console asks of the platform's directory route, how
// it holds the answer of one back so that it comes after the answers to the searches that follow,
// and how it says how long the typing pauses.

// As long as a journey's assertions wait for what the page shows.
const SEARCH_TIMEOUT_MS = 10_000;

// The text a request searches the directory for, or null for a request that is no such search.
function readSearchedText(request: Request): string | null {
	const url = request.url();
	return DIRECTORY_SEARCH.test(url) ? new URL(url).searchParams.get('q') : null;
}

// The texts that the console has asked the directory for since this call, in the order it asked.
export function watchDirectorySearches(page: Page): () => readonly string[] {
	const texts: string[] = [];
	page.on('request', (request) => {
		const text = readSearchedText(request);
		if (text !== null) texts.push(text);
	});
	return () => [...texts];
}

// Settles once the console asks the directory for `text`: start it before what asks.
export async function waitForSearch(page: Page, text: string): Promise<void> {
	await page.waitForRequest((request) => readSearchedText(request) === text, {
		timeout: SEARCH_TIMEOUT_MS
	});
}

// Stops the page's timers where they are: none fires until the journey moves the clock on
// (`page.clock.runFor`) or lets it run (`page.clock.resume`), which is how a journey says how long
// the typing pauses, the same on a loaded machine as on a free one.
export async function freezeTimers(page: Page): Promise<void> {
	await page.clock.install();
	// `pauseAt` takes a time after the clock's own: a second on from now, where the clock stops.
	await page.clock.pauseAt(new Date(Date.now() + 1_000));
}

// Holds back the platform's answer to the search for `text`, as a slow network does, until the
// journey gives it to the page: the platform has answered by then, and the page gets the answer
// late. The returned function gives it, and settles once the page has had the time to act on it.
export async function holdDirectorySearch(page: Page, text: string): Promise<() => Promise<void>> {
	const released = Promise.withResolvers<void>();
	await page.route(DIRECTORY_SEARCH, async (route) => {
		if (readSearchedText(route.request()) !== text) {
			await route.fallback();
			return;
		}
		const response = await route.fetch();
		await released.promise;
		await route.fulfill({ response });
	});
	return async () => {
		const delivered = page.waitForResponse(
			(response) => readSearchedText(response.request()) === text,
			{ timeout: SEARCH_TIMEOUT_MS }
		);
		released.resolve();
		await (await delivered).finished();
		// A frame, then another, which the page draws once it has acted on what it received.
		await page.evaluate(
			() =>
				new Promise<void>((resolve) => {
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							resolve();
						});
					});
				})
		);
	};
}
