import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
	fetchContainerIds,
	removeLeftoverContainers,
	runContainer,
	type Container
} from './harness/docker.js';
import { POSTGRES_IMAGE } from './harness/postgres.js';
import { isProcessRunning } from './harness/processes.js';
import { startFromSources } from './harness/service-process.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// What a run says it started.
const startedByRun = z.object({ containerId: z.string(), servicePid: z.number() });

const containers: Container[] = [];

// Starts a run and kills it as the system does one that takes too much memory: nothing of it runs
// after that. Returns what it had started.
async function killRun(): Promise<z.infer<typeof startedByRun>> {
	// With the environment of this run, where the docker command finds which Docker to use.
	const env = Object.fromEntries(
		Object.entries(process.env).flatMap(([name, value]) =>
			value === undefined ? [] : [[name, value] as const]
		)
	);
	const run = startFromSources(['test/harness/run-to-kill.ts'], env);
	const started = await waitForValue(
		async () => run.stdout[0] ?? null,
		'the run to start its container and its service',
		{ timeoutMs: 40_000 }
	);
	run.kill();
	await run.waitForExit();
	return startedByRun.parse(JSON.parse(started));
}

afterEach(async () => {
	await Promise.all(containers.splice(0).map((container) => container.remove()));
});

describe('a run of the tests that a signal killed', () => {
	it('leaves no service running', async () => {
		const { servicePid } = await killRun();

		await waitUntil(async () => !isProcessRunning(servicePid), 'the service to end');
	});

	it('has its containers removed by the next run, which leaves those of a run that goes on', async () => {
		const ofThisRun = await runContainer([POSTGRES_IMAGE, 'sleep', 'infinity']);
		containers.push(ofThisRun);
		const { containerId } = await killRun();
		expect(await fetchContainerIds()).toEqual(expect.arrayContaining([ofThisRun.id, containerId]));

		await removeLeftoverContainers();

		await waitUntil(
			async () => !(await fetchContainerIds()).includes(containerId),
			'the container of the killed run to be removed'
		);
		expect(await fetchContainerIds()).toContain(ofThisRun.id);
	});
});
