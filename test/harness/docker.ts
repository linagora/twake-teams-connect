import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

// Every container of the suite carries this label, so the leftovers of an interrupted run are easy
// to find with `docker ps --filter label=twake-teams-connect.test`.
const TEST_LABEL = 'twake-teams-connect.test=true';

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
	const id = (await docker(['run', '--detach', '--label', TEST_LABEL, ...args])).trim();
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
		remove: async () => {
			await docker(['rm', '--force', '--volumes', id]);
		}
	};
}

async function docker(args: readonly string[]): Promise<string> {
	return (await execFileAsync('docker', args)).stdout;
}
