import { execFile } from 'node:child_process';
import { hostname } from 'node:os';
import { promisify } from 'node:util';

import { isProcessRunning } from './processes.js';

const execFileAsync = promisify(execFile);

// Every container of the suite carries this label, so the leftovers of an interrupted run are easy
// to find with `docker ps --filter label=twake-teams-connect.test`.
const TEST_LABEL = 'twake-teams-connect.test';
// What started the container: the next run removes it once this process is gone. The machine is
// named too, since several may use the same Docker.
const MACHINE_LABEL = `${TEST_LABEL}.machine`;
const PROCESS_LABEL = `${TEST_LABEL}.process`;

export const LABEL_ARGS: readonly string[] = [
	'--label',
	`${TEST_LABEL}=true`,
	'--label',
	`${MACHINE_LABEL}=${hostname()}`,
	'--label',
	`${PROCESS_LABEL}=${String(process.pid)}`
];

export interface Container {
	readonly id: string;
	fetchHostPort(containerPort: number): Promise<number>;
	pause(): Promise<void>;
	unpause(): Promise<void>;
	// Stops the container and starts it again, with its volumes and its published ports.
	restart(): Promise<void>;
	remove(): Promise<void>;
}

export async function runContainer(args: readonly string[]): Promise<Container> {
	const id = (await docker(['run', '--detach', ...LABEL_ARGS, ...args])).trim();
	return {
		id,
		fetchHostPort: async (containerPort) => {
			const mapping = await docker(['port', id, `${containerPort}/tcp`]);
			const port = Number(mapping.split('\n')[0]?.split(':').at(-1));
			if (!Number.isInteger(port)) {
				throw new Error(`Container port ${containerPort} is not published`);
			}
			return port;
		},
		pause: async () => {
			await docker(['pause', id]);
		},
		unpause: async () => {
			await docker(['unpause', id]);
		},
		restart: async () => {
			await docker(['restart', id]);
		},
		remove: () => removeContainer(id)
	};
}

// The containers that the runs of this machine started, the one that goes on included.
export async function fetchContainerIds(): Promise<readonly string[]> {
	return (await fetchStartedContainers()).map(({ id }) => id);
}

// Removes the containers of the runs that a signal killed, which no afterAll removed (see
// end-with-tests.ts): each homeserver would keep its memory until the machine has none left for a
// run. A removal that fails stops no run: Docker refuses the second one when two runs that start
// together remove the same container, and the next run tries the others again.
export async function removeLeftoverContainers(): Promise<void> {
	const leftovers = (await fetchStartedContainers()).filter(
		({ startedBy }) => !isProcessRunning(startedBy)
	);
	await Promise.allSettled(leftovers.map(({ id }) => removeContainer(id)));
}

async function removeContainer(id: string): Promise<void> {
	await docker(['rm', '--force', '--volumes', id]);
}

interface StartedContainer {
	readonly id: string;
	// The id of the process that started it.
	readonly startedBy: number;
}

async function fetchStartedContainers(): Promise<readonly StartedContainer[]> {
	const listed = await docker([
		'ps',
		'--all',
		'--no-trunc',
		'--filter',
		`label=${MACHINE_LABEL}=${hostname()}`,
		'--format',
		`{{.ID}} {{.Label "${PROCESS_LABEL}"}}`
	]);
	return listed
		.split('\n')
		.filter((line) => line !== '')
		.map((line) => {
			const [id = '', startedBy] = line.split(' ');
			return { id, startedBy: Number(startedBy) };
		});
}

async function docker(args: readonly string[]): Promise<string> {
	return (await execFileAsync('docker', args)).stdout;
}
