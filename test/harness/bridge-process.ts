import { randomBytes } from 'node:crypto';

import {
	findFreePort,
	runCommand,
	startServiceProcess,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';
import { makeTeamsEnv, makeTestTeams } from './teams.js';

export interface BridgePorts {
	readonly http: number;
	readonly metrics: number;
	readonly simulator: number;
}

export interface RunningBridge {
	readonly process: ServiceProcess;
	readonly ports: BridgePorts;
	readonly httpUrl: string;
	readonly metricsUrl: string;
	readonly simulatorUrl: string;
}

export function startBridgeProcess(env: ServiceEnv): ServiceProcess {
	return startServiceProcess('src/main.ts', env);
}

export async function startBridge(env: ServiceEnv, httpPort: number): Promise<RunningBridge> {
	return startBridgeOn(env, await findBridgePorts(httpPort));
}

export async function findBridgePorts(httpPort: number): Promise<BridgePorts> {
	return { http: httpPort, metrics: await findFreePort(), simulator: await findFreePort() };
}

// Browsers reach the bridge and the simulator's sign-in pages on loopback. A bridge started again
// takes the ports of the one before, which the homeserver and the tests know.
export function startBridgeOn(env: ServiceEnv, ports: BridgePorts): RunningBridge {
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
export function makeStandaloneEnv(databaseUrl: string): ServiceEnv {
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
	env: ServiceEnv,
	registration: 'main' | 'double-puppet' = 'main'
): Promise<string> {
	return runCommand(
		'src/homeserver/registration-cli.ts',
		registration === 'double-puppet' ? ['double-puppet'] : [],
		env
	);
}

export function makeToken(): string {
	return randomBytes(32).toString('hex');
}
