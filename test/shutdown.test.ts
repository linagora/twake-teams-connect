import { describe, expect, it } from 'vitest';

import { parseLogLines } from './harness/log-guard.js';
import { PNG } from './harness/media.js';
import { startChat } from './harness/portal-rooms.js';
import { startStack } from './harness/stack.js';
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
			const proxy = stack.homeserverProxy;
			if (proxy === null) throw new Error('The stack has no homeserver proxy');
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
});
