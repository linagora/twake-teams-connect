import { randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres from 'postgres';

import { makeToken } from './bridge-process.js';
import { makeFixtureConsole } from './console-fixture.js';
import type { FakeLdapRest } from './fake-ldap-rest.js';
import type { FakeSso } from './fake-sso.js';
import type { FakeWorkplace } from './fake-workplace.js';
import { PLATFORM_IMAGE_COMMAND, startImageProcess } from './image-process.js';
import { LogGuard, parseLogLines, type LogLine } from './log-guard.js';
import { createDatabase, dumpDatabase } from './postgres.js';
import {
	callService,
	findFreePort,
	END_WITH_TESTS,
	HARNESS_PORTS_END,
	runCommand,
	runCommandToItsEnd,
	startServiceProcess,
	workerSlice,
	type EndedCommand,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';
import { HOST_FROM_CONTAINERS, LISTEN_HOST_FOR_CONTAINERS } from './synapse.js';
import { waitUntil } from './wait.js';

// The bridges the platform starts run from the sources too, as the tests run every service.
export const BRIDGE_COMMAND: readonly string[] = [
	process.execPath,
	'--import',
	'tsx',
	'--import',
	END_WITH_TESTS,
	'--import',
	'./src/instrument.ts',
	'src/main.ts'
];

// The actor the platform's calls to the control plane name.
export const PLATFORM_ACTOR = 'platform@example.test';

// The month of the instant, in UTC, as the statements name it: YYYY-MM.
export function formatMonth(date: Date): string {
	return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

// The month after the instant's, in UTC.
export function formatNextMonth(date: Date): string {
	return formatMonth(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)));
}

export interface RunningPlatform {
	// The internal listener, where the admin API and the organizations' homeservers reach it.
	readonly internalUrl: string;
	// The public listener, where browsers and Graph reach the bridges.
	readonly publicUrl: string;
	readonly adminToken: string;
	// The key that sealed the bridges' secrets from its first start, for a test that changes it.
	readonly secretKey: string;
	// Its own database, for a test that seeds what no interface of the platform gives yet.
	readonly databaseUrl: string;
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
	// Runs the platform's command line against it, and gives how it ended, failures included.
	runCliToItsEnd(args: readonly string[]): Promise<EndedCommand>;
	// Writes a JSON file the command line reads, as the tenants.
	writeJsonFile(name: string, value: unknown): Promise<string>;
	// Whether a database, or a role, the platform manages exists: what a deletion asks it to drop.
	databaseExists(name: string): Promise<boolean>;
	roleExists(name: string): Promise<boolean>;
	dumpDatabase(): Promise<string>;
	// The violations of every process of the platform the test started, restarts included.
	findLogViolations(): readonly string[];
	// Each start of the bridge's process so far, the last one last, restarts of the platform
	// included.
	findBridgeStarts(bridgeId: string): readonly BridgeStart[];
	// Each end of the bridge's process so far, as the platform's log tells it.
	findBridgeEnds(bridgeId: string): readonly BridgeEnd[];
	// The bridge's log lines, or the platform's about the bridge, with this message.
	findBridgeLogLines(bridgeId: string, message: string): readonly LogLine[];
	// The platform's own log lines with this message, restarts included.
	findLogLines(message: string): readonly LogLine[];
	// The lines of the platform's standard error, its bridges' included.
	findErrorOutput(): readonly string[];
	// Stops the platform, then starts it again with the same settings and database, the settings
	// given replacing those of its first start, as when the deployment team changes the release's
	// values. An empty value leaves its setting unset.
	restart(settings?: ServiceEnv): Promise<void>;
	// Stops the platform, and gives each exit that was not 0, with its last lines.
	stop(): Promise<readonly string[]>;
}

export interface ApiAnswer {
	readonly status: number;
	readonly body: unknown;
}

// A bridge's process, as the platform's log tells its start: its pid, null for a command that
// could not start, and the loopback ports it listens on.
export interface BridgeStart {
	readonly pid: number | null;
	readonly httpPort: number;
	readonly metricsPort: number;
	readonly simulatorPort: number;
}

// The bridges' ports of each Vitest worker's platforms come from a range of its own, above the
// ports the harness takes for its services and below the system's: two workers' platforms never
// give their bridges the same port, though two runs at once on one machine may.
const BRIDGE_PORTS_PER_WORKER = 600;
const bridgePortsFrom = HARNESS_PORTS_END + workerSlice * BRIDGE_PORTS_PER_WORKER;
export const PLATFORM_BRIDGE_PORTS: { readonly from: number; readonly to: number } = {
	from: bridgePortsFrom,
	to: bridgePortsFrom + BRIDGE_PORTS_PER_WORKER - 1
};

// How a bridge's process ended: a stop as a SIGTERM asks ends it with 0 and no signal.
export interface BridgeEnd {
	readonly exitCode: unknown;
	readonly signal: unknown;
}

// The console of the platform, which a test turns on with a fake of Twake's SSO.
export interface PlatformConsoleOptions {
	readonly sso: FakeSso;
	// The email addresses of the platform admins.
	readonly platformAdmins: readonly string[];
	// The built console the platform serves: a fixture that holds a page and a script by default,
	// and the image's own when the platform runs from an image.
	readonly directory?: string;
	// Twake Workplace's directory, which tells who administers each organization: none by default,
	// so that only the platform admins sign in.
	readonly ldapRest?: FakeLdapRest;
}

export interface PlatformOptions {
	// More BRIDGE_ settings, which every bridge of the platform gets.
	readonly bridgeSettings?: ServiceEnv;
	// More settings of the platform's own, or others in place of the harness's.
	readonly settings?: ServiceEnv;
	readonly console?: PlatformConsoleOptions;
	// Runs once the platform's database exists and before the platform starts: a test that needs the
	// rows of an older build migrates the database up to that build and writes them there.
	readonly prepareDatabase?: (databaseUrl: string) => Promise<void>;
	// Runs the platform as this image does, with the image's own command for its bridges, rather
	// than from the sources (Linux only).
	readonly image?: string;
	// Gives the platform back as its process runs, ready or not, to a test that holds it where it
	// starts. The test then asks for its readiness itself, and stops it.
	readonly waitUntilReady?: boolean;
}

// Where the platform runs: from the sources, as the tests run every service, with a fixture for a
// console, or as its image runs it, with the console the image carries.
interface Launcher {
	// The settings that depend on where it runs.
	readonly env: ServiceEnv;
	// The console it serves unless a test names another, null for the image's own.
	makeConsoleDirectory(): Promise<string | null>;
	start(env: ServiceEnv): ServiceProcess;
}

function makeLauncher(image: string | undefined): Launcher {
	if (image === undefined) {
		return {
			env: { PLATFORM_BRIDGE_COMMAND: JSON.stringify(BRIDGE_COMMAND) },
			makeConsoleDirectory: makeFixtureConsole,
			start: (env) => startServiceProcess('src/platform/main.ts', env)
		};
	}
	return {
		env: {},
		makeConsoleDirectory: async () => null,
		start: (env) => startImageProcess(image, PLATFORM_IMAGE_COMMAND, env)
	};
}

export async function startPlatform(
	postgresAdminUrl: string,
	workplace: FakeWorkplace,
	options: PlatformOptions = {}
): Promise<RunningPlatform> {
	const internalPort = await findFreePort();
	const internalUrl = `http://127.0.0.1:${internalPort}`;
	let publicPort = await findFreePort();
	while (publicPort === internalPort) publicPort = await findFreePort();
	const publicUrl = `http://127.0.0.1:${publicPort}`;
	const logGuard = new LogGuard();
	const adminToken = logGuard.addCanary(makeToken());
	const secretKey = logGuard.addCanary(randomBytes(32).toString('base64'));
	const databaseUrl = await createDatabase(postgresAdminUrl);
	await options.prepareDatabase?.(databaseUrl);
	const launcher = makeLauncher(options.image);
	let consoleEnv: ServiceEnv = {};
	if (options.console !== undefined) {
		options.console.sso.registerConsole(publicUrl);
		const directory = options.console.directory ?? (await launcher.makeConsoleDirectory());
		consoleEnv = makeConsoleEnv(options.console, directory, logGuard);
	}
	const env: ServiceEnv = {
		DATABASE_URL: databaseUrl,
		HTTP_HOST: LISTEN_HOST_FOR_CONTAINERS,
		INTERNAL_PORT: String(internalPort),
		PUBLIC_PORT: String(publicPort),
		LOG_LEVEL: 'debug',
		PLATFORM_ADMIN_TOKEN: adminToken,
		PLATFORM_SECRET_KEY: secretKey,
		// The test's browser and the simulator's notifications reach the bridges there.
		PLATFORM_PUBLIC_URL: publicUrl,
		PLATFORM_INTERNAL_URL: `http://${HOST_FROM_CONTAINERS}:${internalPort}`,
		PLATFORM_BRIDGE_READY_TIMEOUT_SECONDS: '180',
		PLATFORM_BRIDGE_PORTS_FROM: String(PLATFORM_BRIDGE_PORTS.from),
		PLATFORM_BRIDGE_PORTS_TO: String(PLATFORM_BRIDGE_PORTS.to),
		PLATFORM_DATABASE_ADMIN_URL: postgresAdminUrl,
		CONTROL_PLANE_URL: workplace.controlPlaneUrl,
		CONTROL_PLANE_TOKEN: logGuard.addCanary(workplace.token),
		CONTROL_PLANE_ACTOR: PLATFORM_ACTOR,
		BRIDGE_TEAMS_ADAPTER: 'simulator',
		BRIDGE_MICROSOFT_CLIENT_ID: randomUUID(),
		BRIDGE_MICROSOFT_CLIENT_SECRET: logGuard.addCanary(makeToken()),
		BRIDGE_LOG_LEVEL: 'debug',
		...launcher.env,
		...consoleEnv,
		...options.bridgeSettings,
		...options.settings
	};
	const processes: ServiceProcess[] = [];
	// The settings the restarts changed: each start uses them in place of the first start's.
	const changedSettings: Record<string, string> = {};
	const spawn = (): ServiceProcess => {
		const platform = launcher.start({ ...env, ...changedSettings });
		processes.push(platform);
		return platform;
	};
	const start = async (): Promise<void> => {
		const platform = spawn();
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
	const findBridgeLines = (bridgeId: string, message: string) =>
		processes
			.flatMap((platform) => parseLogLines(platform))
			.filter((line) => line['msg'] === message && line['bridge'] === bridgeId);
	const cliEnv = { PLATFORM_URL: internalUrl, PLATFORM_ADMIN_TOKEN: adminToken };
	if (options.waitUntilReady === false) spawn();
	else await start();
	return {
		internalUrl,
		publicUrl,
		adminToken,
		secretKey,
		databaseUrl,
		logGuard,
		callApi: async (method, path, body, headers = { authorization: `Bearer ${adminToken}` }) => {
			const answer = await callService(`${internalUrl}/api${path}`, {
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
		runCli: (args) => runCommand('src/platform/cli.ts', args, cliEnv),
		runCliToItsEnd: (args) => runCommandToItsEnd('src/platform/cli.ts', args, cliEnv),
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
		roleExists: async (name) => {
			const sql = postgres(postgresAdminUrl, { max: 1, onnotice: () => undefined });
			try {
				return (await sql`select 1 from pg_roles where rolname = ${name}`).length === 1;
			} finally {
				await sql.end({ timeout: 5 });
			}
		},
		dumpDatabase: () => dumpDatabase(databaseUrl),
		findLogViolations: () => processes.flatMap((platform) => logGuard.findViolations(platform)),
		findBridgeStarts: (bridgeId) =>
			findBridgeLines(bridgeId, 'bridge process started').map((line) => ({
				pid: typeof line['pid'] === 'number' ? line['pid'] : null,
				httpPort: Number(line['httpPort']),
				metricsPort: Number(line['metricsPort']),
				simulatorPort: Number(line['simulatorPort'])
			})),
		findBridgeEnds: (bridgeId) =>
			findBridgeLines(bridgeId, 'bridge process ended').map((line) => ({
				exitCode: line['exitCode'],
				signal: line['signal']
			})),
		findBridgeLogLines: findBridgeLines,
		findLogLines: (message) =>
			processes
				.flatMap((platform) => parseLogLines(platform))
				.filter((line) => line['msg'] === message),
		findErrorOutput: () => processes.flatMap((platform) => platform.stderr),
		restart: async (settings = {}) => {
			const failures = await stopLast();
			if (failures.length > 0)
				throw new Error(`The platform stopped badly: ${failures.join('\n')}`);
			Object.assign(changedSettings, settings);
			await start();
		},
		stop: stopLast
	};
}

// The settings of the console: Twake's SSO, as its fake is, the platform admins, Twake Workplace's
// directory, and the console's own files, unless the platform has its own.
function makeConsoleEnv(
	options: PlatformConsoleOptions,
	directory: string | null,
	logGuard: LogGuard
): ServiceEnv {
	return {
		SSO_ISSUER: options.sso.issuer,
		SSO_PLATFORM_CLIENT_SECRET: logGuard.addCanary(options.sso.platformClientSecret),
		PLATFORM_ADMINS: options.platformAdmins.join(','),
		...(directory === null ? {} : { CONSOLE_DIR: directory }),
		...(options.ldapRest === undefined
			? {}
			: {
					LDAP_REST_URL: options.ldapRest.url,
					LDAP_REST_SERVICE_ID: options.ldapRest.serviceId,
					LDAP_REST_HMAC_SECRET: logGuard.addCanary(options.ldapRest.secret)
				})
	};
}

async function isReady(internalUrl: string): Promise<boolean> {
	try {
		return (await fetch(`${internalUrl}/health/ready`)).ok;
	} catch {
		return false;
	}
}
