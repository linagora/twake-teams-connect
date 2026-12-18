import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';

import { makeToken } from './bridge-process.js';
import type { FakeWorkplace } from './fake-workplace.js';
import { LogGuard } from './log-guard.js';
import { createDatabase, dumpDatabase } from './postgres.js';
import {
	findFreePort,
	runCommand,
	startServiceProcess,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';
import { HOST_FROM_CONTAINERS, LISTEN_HOST_FOR_CONTAINERS } from './synapse.js';
import { waitUntil } from './wait.js';

// The bridges the platform starts run from the sources too, as the tests run every service.
const BRIDGE_COMMAND = [
	process.execPath,
	'--import',
	'tsx',
	'--import',
	'./src/instrument.ts',
	'src/main.ts'
];

// The actor the platform's calls to the control plane name.
export const PLATFORM_ACTOR = 'platform@example.test';

export interface RunningPlatform {
	// The internal listener, where the admin API and the organizations' homeservers reach it.
	readonly internalUrl: string;
	readonly adminToken: string;
	// Its secrets and the bridges' are canaries: a log line holding one fails the test.
	readonly logGuard: LogGuard;
	// Calls the admin API, with the admin token unless the call gives other headers.
	callApi(
		method: string,
		path: string,
		body?: unknown,
		headers?: Record<string, string>
	): Promise<ApiAnswer>;
	// Runs the platform's command line against it, and gives what it printed.
	runCli(args: readonly string[]): Promise<string>;
	// Writes a JSON file the command line reads, as the tenants.
	writeJsonFile(name: string, value: unknown): Promise<string>;
	databaseExists(name: string): Promise<boolean>;
	dumpDatabase(): Promise<string>;
	// The violations of every process of the platform the test started, restarts included.
	findLogViolations(): readonly string[];
	// Stops the platform, then starts it again with the same settings and database.
	restart(): Promise<void>;
	// Stops the platform, and gives each exit that was not 0, with its last lines.
	stop(): Promise<readonly string[]>;
}

export interface ApiAnswer {
	readonly status: number;
	readonly body: unknown;
}

export async function startPlatform(
	postgresAdminUrl: string,
	workplace: FakeWorkplace
): Promise<RunningPlatform> {
	const internalPort = await findFreePort();
	const internalUrl = `http://127.0.0.1:${internalPort}`;
	const logGuard = new LogGuard();
	const adminToken = logGuard.addCanary(makeToken());
	const databaseUrl = await createDatabase(postgresAdminUrl);
	const env: ServiceEnv = {
		DATABASE_URL: databaseUrl,
		HTTP_HOST: LISTEN_HOST_FOR_CONTAINERS,
		INTERNAL_PORT: String(internalPort),
		LOG_LEVEL: 'debug',
		PLATFORM_ADMIN_TOKEN: adminToken,
		PLATFORM_SECRET_KEY: logGuard.addCanary(randomBytes(32).toString('base64')),
		PLATFORM_PUBLIC_URL: 'http://127.0.0.1:9',
		PLATFORM_INTERNAL_URL: `http://${HOST_FROM_CONTAINERS}:${internalPort}`,
		PLATFORM_BRIDGE_COMMAND: JSON.stringify(BRIDGE_COMMAND),
		PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS: '180',
		PLATFORM_DATABASE_ADMIN_URL: postgresAdminUrl,
		ORGANIZATIONS_NAMESPACE: workplace.namespace,
		KUBERNETES_API_URL: workplace.kubernetesUrl,
		KUBERNETES_TOKEN_FILE: workplace.tokenFile,
		CONTROL_PLANE_URL: workplace.controlPlaneUrl,
		CONTROL_PLANE_OPS_TOKEN: logGuard.addCanary(workplace.opsToken),
		CONTROL_PLANE_ACTOR: PLATFORM_ACTOR,
		BRIDGE_TEAMS_ADAPTER: 'simulator',
		BRIDGE_MICROSOFT_CLIENT_ID: randomUUID(),
		BRIDGE_MICROSOFT_CLIENT_SECRET: logGuard.addCanary(makeToken()),
		BRIDGE_LOG_LEVEL: 'debug'
	};
	logGuard.addCanary(workplace.serviceAccountToken);
	const processes: ServiceProcess[] = [];
	const start = async (): Promise<void> => {
		const platform = startServiceProcess('src/platform/main.ts', env);
		processes.push(platform);
		await waitUntil(
			async () => platform.exitCode !== null || (await isReady(internalUrl)),
			'the platform to be ready',
			{ timeoutMs: 60_000 }
		);
		if (platform.exitCode !== null) {
			throw new Error(
				`The platform stopped: ${platform.describeExit()}\n${platform.stdout.slice(-20).join('\n')}`
			);
		}
	};
	const stopLast = async (): Promise<readonly string[]> => {
		const platform = processes.at(-1);
		if (platform === undefined) return [];
		const exitCode = await platform.stop();
		return exitCode === 0
			? []
			: [`${platform.describeExit()}:\n${platform.stdout.slice(-20).join('\n')}`];
	};
	await start();
	return {
		internalUrl,
		adminToken,
		logGuard,
		callApi: async (method, path, body, headers = { authorization: `Bearer ${adminToken}` }) => {
			const answer = await fetch(`${internalUrl}/api${path}`, {
				method,
				headers: {
					...headers,
					...(body === undefined ? {} : { 'content-type': 'application/json' })
				},
				body: body === undefined ? undefined : JSON.stringify(body)
			});
			const text = await answer.text();
			return { status: answer.status, body: text === '' ? null : (JSON.parse(text) as unknown) };
		},
		runCli: (args) =>
			runCommand('src/platform/cli.ts', args, {
				PLATFORM_URL: internalUrl,
				PLATFORM_ADMIN_TOKEN: adminToken
			}),
		writeJsonFile: async (name, value) => {
			const path = join(tmpdir(), `${name}-${makeToken().slice(0, 8)}.json`);
			await writeFile(path, JSON.stringify(value));
			return path;
		},
		databaseExists: async (name) => {
			const sql = postgres(postgresAdminUrl, { max: 1, onnotice: () => undefined });
			try {
				return (await sql`select 1 from pg_database where datname = ${name}`).length === 1;
			} finally {
				await sql.end({ timeout: 5 });
			}
		},
		dumpDatabase: () => dumpDatabase(databaseUrl),
		findLogViolations: () => processes.flatMap((platform) => logGuard.findViolations(platform)),
		restart: async () => {
			const failures = await stopLast();
			if (failures.length > 0)
				throw new Error(`The platform stopped badly: ${failures.join('\n')}`);
			await start();
		},
		stop: stopLast
	};
}

async function isReady(internalUrl: string): Promise<boolean> {
	try {
		return (await fetch(`${internalUrl}/health/ready`)).ok;
	} catch {
		return false;
	}
}
