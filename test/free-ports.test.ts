import { once } from 'node:events';
import { createServer, type Server } from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { findFreePort } from './harness/service-process.js';

// Linux hands out ports of its own from 32768, macOS from 49152, and Docker publishes a container's
// port in the same range: a port of the tests' services must come from below.
const SYSTEM_RANGES_START = 32_768;

const servers: Server[] = [];

async function listenOn(port: number): Promise<void> {
	const server = createServer();
	servers.push(server);
	server.listen(port, '127.0.0.1');
	await once(server, 'listening');
}

afterEach(async () => {
	await Promise.all(
		servers.splice(0).map(async (server) => {
			server.close();
			await once(server, 'close');
		})
	);
});

describe('the ports of the services the tests start', () => {
	it('come from below the ranges where the system and Docker pick ports of their own', async () => {
		for (let index = 0; index < 20; index += 1) {
			expect(await findFreePort()).toBeLessThan(SYSTEM_RANGES_START);
		}
	});

	it('are never the same twice in a run, even once the first is closed again', async () => {
		const ports = new Set<number>();
		for (let index = 0; index < 50; index += 1) ports.add(await findFreePort());

		expect(ports.size).toBe(50);
	});

	it('never are a port another process listens on', async () => {
		const first = await findFreePort();
		const taken = [first + 1, first + 2, first + 3];
		for (const port of taken) await listenOn(port);

		expect(taken).not.toContain(await findFreePort());
	});
});
