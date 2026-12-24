import { runContainer } from './docker.js';
import { POSTGRES_IMAGE } from './postgres.js';
import { startFromSources } from './service-process.js';
import { waitUntil } from './wait.js';

// A run of the tests in small, for test/killed-runs.test.ts to kill: as a test file does, it starts
// a container and a service, which is this file again with the argument `service`. It writes which
// ones as a line of JSON, then goes on.
const READY = 'ready';

if (process.argv[2] === 'service') {
	process.stdout.write(`${READY}\n`);
	setInterval(() => undefined, 60_000);
} else {
	const container = await runContainer([POSTGRES_IMAGE, 'sleep', 'infinity']);
	const service = startFromSources(['test/harness/run-to-kill.ts', 'service'], {});
	await waitUntil(async () => service.stdout.includes(READY), 'the service to be ready');
	const started = { containerId: container.id, servicePid: service.pid };
	process.stdout.write(`${JSON.stringify(started)}\n`);
}
