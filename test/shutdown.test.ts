import { Agent, get } from 'node:http';
import { describe, expect, it } from 'vitest';

import { saveStoredFileUrl } from './harness/file-urls.js';
import { parseLogLines } from './harness/log-guard.js';
import { PNG } from './harness/media.js';
import { startChat } from './harness/portal-rooms.js';
import { getHomeserverProxy, startStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

const DEADLINE_MS = 1_000;

describe('the shutdown', () => {
	// The stack is the test's own: its bridge's exit code 1 is what the test expects.
	it('ends with exit code 1 once a step runs past the deadline, and names that step', async () => {
		const stack = await startStack({
			internalUsers: ['rose'],
			env: { SHUTDOWN_DEADLINE_MS: String(DEADLINE_MS) },
			homeserverProxy: true
		});
		let stopError: unknown;
		try {
			const proxy = getHomeserverProxy(stack);
			const { teamsUser, chat } = await startChat(stack, 'rose', 'Hedy');
			proxy.setUploadFault('stall');
			await stack.simulator.postMessage(chat.id, teamsUser.id, '<p>Une image</p>', [
				{ id: stack.logGuard.makeCanary(), contentType: 'image/png', bytes: PNG }
			]);
			// The inbox worker's pass now waits on an upload the homeserver never answers.
			await waitUntil(async () => proxy.countFaultedUploads() > 0, 'an upload to stall');

			expect(await stack.bridge.process.stop()).toBe(1);
		} finally {
			stopError = await stack.stop().then(
				() => null,
				(error: unknown) => error
			);
		}

		expect(
			parseLogLines(stack.bridge.process).filter(
				(line) => line['msg'] === 'shutdown deadline passed'
			)
		).toEqual([expect.objectContaining({ deadlineMs: DEADLINE_MS, step: 'inbox worker' })]);
		// The stack's error shows what the bridge logged around its stop.
		expect(String(stopError)).toContain('shutdown deadline passed');
	});

	// A client that keeps its connection alive, as a homeserver or a scraper does: the request in
	// flight on it when the server starts to close, here a file URL's whose download the
	// homeserver holds, gets its answer, and the connection then ends.
	it('ends with exit code 0 once it answered a request in flight on a connection kept alive', async () => {
		const stack = await startStack({ homeserverProxy: true });
		const agent = new Agent({ keepAlive: true });
		let stopError: unknown;
		try {
			const proxy = getHomeserverProxy(stack);
			const uploader = await stack.registerUser('ines');
			const secret = await saveStoredFileUrl(stack, uploader, {
				bytes: PNG,
				contentType: 'image/png',
				fileName: 'plan.png'
			});
			proxy.setDownloadFault('held');
			const answer = fetchStatusKeptAlive(new URL(`/files/${secret}`, stack.bridge.httpUrl), agent);
			await waitUntil(async () => proxy.countHeldDownloads() > 0, 'the file download to be held');
			const exit = stack.bridge.process.stop();
			await waitUntil(
				async () =>
					parseLogLines(stack.bridge.process).some(
						(line) => line['msg'] === 'shutdown step started' && line['step'] === 'http'
					),
				'the bridge to start closing its server'
			);
			proxy.setDownloadFault('none');
			proxy.releaseDownloads();

			expect(await answer).toBe(200);
			expect(await exit).toBe(0);
		} finally {
			agent.destroy();
			// Caught, so that it does not hide a failed expectation above.
			stopError = await stack.stop().then(
				() => null,
				(error: unknown) => error
			);
		}

		expect(stopError).toBeNull();
		expect(stack.findLogViolations()).toEqual([]);
	});
});

// The status of a GET sent on a connection of the agent, which keeps it alive afterwards.
function fetchStatusKeptAlive(url: URL, agent: Agent): Promise<number | null> {
	return new Promise((resolve, reject) => {
		get(url, { agent }, (response) => {
			response.resume();
			response.on('end', () => resolve(response.statusCode ?? null));
		}).on('error', reject);
	});
}
