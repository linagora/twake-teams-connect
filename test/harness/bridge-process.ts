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

export interface BridgePorts {
	readonly http: number;
	readonly metrics: number;
	readonly simulator: number;
}

export interface RunningBridge {
	readonly process: BridgeProcess;
	readonly ports: BridgePorts;
	readonly httpUrl: string;
	readonly metricsUrl: string;
	readonly simulatorUrl: string;
}

// The bridge runs from its sources, with only the environment the test gives it.
export function startBridgeProcess(env: BridgeEnv): BridgeProcess {
	return spawnFromSources(['--import', './src/instrument.ts', 'src/main.ts'], env);
}

export async function startBridge(env: BridgeEnv, httpPort: number): Promise<RunningBridge> {
	return startBridgeOn(env, await findBridgePorts(httpPort));
}

export async function findBridgePorts(httpPort: number): Promise<BridgePorts> {
	return { http: httpPort, metrics: await findFreePort(), simulator: await findFreePort() };
}

// Browsers reach the bridge and the simulator's sign-in pages on loopback. A bridge started again
// takes the ports of the one before, which the homeserver and the tests know.
export function startBridgeOn(env: BridgeEnv, ports: BridgePorts): RunningBridge {
	const httpUrl = `http://127.0.0.1:${ports.http}`;
	const simulatorUrl = `http://127.0.0.1:${ports.simulator}`;
	return {
		process: startBridgeProcess({
			PUBLIC_URL: httpUrl,
			SIMULATOR_PUBLIC_URL: simulatorUrl,
			...env,
			HTTP_PORT: String(ports.http),
			METRICS_PORT: String(ports.metrics),
			SIMULATOR_PORT: String(ports.simulator)
		}),
		ports,
		httpUrl,
		metricsUrl: `http://127.0.0.1:${ports.metrics}`,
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
		DOUBLE_PUPPET_AS_TOKEN: makeToken(),
		HTTP_HOST: '127.0.0.1',
		LOG_LEVEL: 'debug',
		...makeTeamsEnv(makeTestTeams([]))
	};
}

// The registration the CLI prints: the main one, or the double-puppeting one (#7).
export async function runRegistrationCli(
	env: BridgeEnv,
	registration: 'main' | 'double-puppet' = 'main'
): Promise<string> {
	const cli = spawnFromSources(
		[
			'src/homeserver/registration-cli.ts',
			...(registration === 'double-puppet' ? ['double-puppet'] : [])
		],
		env
	);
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
