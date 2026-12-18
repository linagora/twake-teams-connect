import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runContainer } from './docker.js';
import { findFreePort } from './service-process.js';
import { waitUntil } from './wait.js';

const SYNAPSE_IMAGE = 'matrixdotorg/synapse:v1.160.0';
const SYNAPSE_CONFIG_DIR = fileURLToPath(new URL('../../dev/synapse', import.meta.url));

export const SERVER_NAME = 'localhost';

// Synapse reaches the bridge, which runs on the host, through this name.
export const HOST_FROM_CONTAINERS = 'host.docker.internal';

// The address a process of the host listens on for Synapse. Docker Desktop forwards the host name
// it is given to the host's loopback; on Linux, it leads to the Docker bridge, so the process must
// listen beyond loopback.
export const LISTEN_HOST_FOR_CONTAINERS = process.platform === 'linux' ? '0.0.0.0' : '127.0.0.1';

export interface Synapse {
	readonly url: string;
	remove(): Promise<void>;
}

// The settings a stack gives its homeserver over dev/synapse/homeserver.yaml.
export interface SynapseSettings {
	// max_upload_size, in Synapse's notation, such as 64K.
	readonly maxUploadSize?: string;
}

// The bridge's two registrations, which dev/synapse/homeserver.yaml names: the main one, and the
// one that lets the bridge act as the allowlisted internal users (#7).
export interface Registrations {
	readonly main: string;
	readonly doublePuppet: string;
}

export async function startSynapse(
	registrations: Registrations,
	settings: SynapseSettings = {}
): Promise<Synapse> {
	const registrationDir = await mkdtemp(join(tmpdir(), 'teams-connect-registration-'));
	await writeFile(join(registrationDir, 'registration.yaml'), registrations.main);
	await writeFile(join(registrationDir, 'double-puppet.yaml'), registrations.doublePuppet);
	if (settings.maxUploadSize !== undefined) {
		await writeFile(
			join(registrationDir, 'homeserver.yaml'),
			`max_upload_size: ${JSON.stringify(settings.maxUploadSize)}\n`
		);
	}
	const container = await runContainer([
		`--add-host=${HOST_FROM_CONTAINERS}:host-gateway`,
		'--publish',
		'127.0.0.1::8008',
		'--volume',
		`${SYNAPSE_CONFIG_DIR}:/config:ro`,
		'--volume',
		`${registrationDir}:/registration:ro`,
		'--tmpfs',
		'/data',
		'--entrypoint',
		'sh',
		SYNAPSE_IMAGE,
		'/config/start.sh'
	]);
	const url = `http://127.0.0.1:${await container.fetchHostPort(8008)}`;
	await waitUntil(() => isHealthy(url), 'Synapse to answer', { timeoutMs: 90_000 });
	return {
		url,
		remove: async () => {
			await container.remove();
			await rm(registrationDir, { recursive: true, force: true });
		}
	};
}

// The Synapse of a Twake Workplace organization, as the chat control plane runs it: it keeps its
// data when it starts again, at the same address, and loads at each start the application services
// its values name, none at first.
export interface OrganizationSynapse extends Synapse {
	// How many times it started again to load registrations.
	readonly restarts: number;
	// Starts again with these registrations, by name, and only these.
	loadRegistrations(registrations: ReadonlyMap<string, string>): Promise<void>;
}

export async function startOrganizationSynapse(): Promise<OrganizationSynapse> {
	const registrationDir = await mkdtemp(join(tmpdir(), 'teams-connect-organization-'));
	await writeAppServices(registrationDir, []);
	const port = await findFreePort();
	const container = await runContainer([
		`--add-host=${HOST_FROM_CONTAINERS}:host-gateway`,
		'--publish',
		`127.0.0.1:${port}:8008`,
		'--volume',
		`${SYNAPSE_CONFIG_DIR}:/config:ro`,
		'--volume',
		`${registrationDir}:/registration:ro`,
		// An anonymous volume, which a restart keeps and the removal deletes.
		'--volume',
		'/data',
		'--entrypoint',
		'sh',
		SYNAPSE_IMAGE,
		'/config/start.sh'
	]);
	const url = `http://127.0.0.1:${port}`;
	await waitUntil(() => isHealthy(url), 'Synapse to answer', { timeoutMs: 90_000 });
	let restarts = 0;
	return {
		url,
		get restarts() {
			return restarts;
		},
		loadRegistrations: async (registrations) => {
			const files = [];
			for (const [name, registration] of registrations) {
				await writeFile(join(registrationDir, `${name}.yaml`), registration);
				files.push(`/registration/${name}.yaml`);
			}
			await writeAppServices(registrationDir, files);
			await container.restart();
			restarts += 1;
			await waitUntil(() => isHealthy(url), 'Synapse to answer again', { timeoutMs: 90_000 });
		},
		remove: async () => {
			await container.remove();
			await rm(registrationDir, { recursive: true, force: true });
		}
	};
}

// The settings that win over dev/synapse/homeserver.yaml: the registrations to load, by path.
async function writeAppServices(registrationDir: string, files: readonly string[]): Promise<void> {
	await writeFile(
		join(registrationDir, 'homeserver.yaml'),
		`app_service_config_files: ${JSON.stringify(files)}\n`
	);
}

async function isHealthy(url: string): Promise<boolean> {
	try {
		return (await fetch(`${url}/health`)).ok;
	} catch {
		return false;
	}
}
