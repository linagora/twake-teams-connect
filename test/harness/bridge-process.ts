import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { makeTeamsEnv, makeTestTeams } from './teams.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STOP_TIMEOUT_MS = 15_000;

export type BridgeEnv = Readonly<Record<string, string>>;

export interface BridgeProcess {
	readonly stdout: readonly string[];
	readonly stderr: readonly string[];
	readonly exitCode: number | null;
	waitForExit(): Promise<number | null>;
	stop(): Promise<number | null>;
}

export interface RunningBridge {
	readonly process: BridgeProcess;
	readonly httpUrl: string;
	readonly metricsUrl: string;
	readonly simulatorUrl: string;
}

// The bridge runs from its sources, with only the environment the test gives it.
export function startBridgeProcess(env: BridgeEnv): BridgeProcess {
	return spawnFromSources(['--import', './src/instrument.ts', 'src/main.ts'], env);
}

// Browsers reach the bridge and the simulator's sign-in pages on loopback.
export async function startBridge(env: BridgeEnv, httpPort: number): Promise<RunningBridge> {
	const metricsPort = await findFreePort();
	const simulatorPort = await findFreePort();
	const httpUrl = `http://127.0.0.1:${httpPort}`;
	const simulatorUrl = `http://127.0.0.1:${simulatorPort}`;
	return {
		process: startBridgeProcess({
			PUBLIC_URL: httpUrl,
			SIMULATOR_PUBLIC_URL: simulatorUrl,
			...env,
			HTTP_PORT: String(httpPort),
			METRICS_PORT: String(metricsPort),
			SIMULATOR_PORT: String(simulatorPort)
		}),
		httpUrl,
		metricsUrl: `http://127.0.0.1:${metricsPort}`,
		simulatorUrl
	};
}

// A complete environment for a bridge without a running homeserver, nor anyone on its allowlist.
export function makeStandaloneEnv(databaseUrl: string): BridgeEnv {
	return {
		DATABASE_URL: databaseUrl,
		HOMESERVER_URL: 'http://127.0.0.1:9',
		HOMESERVER_NAME: 'localhost',
		APPSERVICE_ID: 'teams-connect-test',
		APPSERVICE_URL: 'http://127.0.0.1:9',
		APPSERVICE_AS_TOKEN: makeToken(),
		APPSERVICE_HS_TOKEN: makeToken(),
		HTTP_HOST: '127.0.0.1',
		LOG_LEVEL: 'debug',
		...makeTeamsEnv(makeTestTeams([]))
	};
}

export async function runRegistrationCli(env: BridgeEnv): Promise<string> {
	const cli = spawnFromSources(['src/homeserver/registration-cli.ts'], env);
	const exitCode = await cli.waitForExit();
	if (exitCode !== 0) throw new Error(`The registration CLI failed:\n${cli.stderr.join('\n')}`);
	return `${cli.stdout.join('\n')}\n`;
}

export function makeToken(): string {
	return randomBytes(32).toString('hex');
}

export async function findFreePort(): Promise<number> {
	const server = createServer();
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	server.close();
	await once(server, 'close');
	if (address === null || typeof address === 'string') throw new Error('No port was assigned');
	return address.port;
}

function spawnFromSources(args: readonly string[], env: BridgeEnv): BridgeProcess {
	const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
		cwd: ROOT,
		env: { PATH: process.env['PATH'] ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe']
	});
	const stdout: string[] = [];
	const stderr: string[] = [];
	createInterface({ input: child.stdout }).on('line', (line) => stdout.push(line));
	createInterface({ input: child.stderr }).on('line', (line) => stderr.push(line));
	// 'close' comes once the output streams are drained too, so no line is missed.
	const closed = new Promise<number | null>((resolve) => {
		child.on('close', (code) => resolve(code));
	});
	return {
		stdout,
		stderr,
		get exitCode() {
			return child.exitCode;
		},
		waitForExit: () => closed,
		stop: async () => {
			if (child.exitCode !== null) return child.exitCode;
			child.kill('SIGTERM');
			const timeout = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
			const code = await closed;
			clearTimeout(timeout);
			return code;
		}
	};
}
