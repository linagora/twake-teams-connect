import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, inject } from 'vitest';

import {
	findBridgePorts,
	makeToken,
	runRegistrationCli,
	startBridgeOn,
	type BridgePorts,
	type RunningBridge
} from './bridge-process.js';
import { startFakeSentry, type FakeSentry } from './fake-sentry.js';
import { startHomeserverProxy, type HomeserverProxy } from './homeserver-proxy.js';
import { LogGuard } from './log-guard.js';
import { TestMatrixUser, type TimelineMessage } from './matrix-user.js';
import { createDatabase } from './postgres.js';
import { findFreePort, type ServiceEnv } from './service-process.js';
import { SimulatorControl } from './simulator.js';
import {
	HOST_FROM_CONTAINERS,
	LISTEN_HOST_FOR_CONTAINERS,
	SERVER_NAME,
	startSynapse
} from './synapse.js';
import { makeTeamsEnv, makeTestTeams, type AllowlistedUser, type TestTeams } from './teams.js';
import { waitForValue, waitUntil } from './wait.js';

const BOT_LOCALPART = 'teamsbot';

// A bridge that ends its stop with another exit code than 0 fails a file whose tests all passed, and
// only its lines, which carry ids only, tell why.
const LINES_BEFORE_STOP = 40;
const STDERR_LINES = 20;

export interface StackOptions {
	// The internal users on the bridge's allowlist, by name: each may link an account in the home
	// tenant and a guest account in the partner tenant.
	readonly internalUsers?: readonly string[];
	readonly env?: ServiceEnv;
	// The homeserver's max_upload_size, in Synapse's notation; its default otherwise.
	readonly maxUploadSize?: string;
	// Whether the bridge reaches the homeserver through a proxy whose faults a test sets.
	readonly homeserverProxy?: boolean;
	// Whether the bridge reports its errors to a fake Sentry the test reads.
	readonly sentry?: boolean;
	// The internal users the double-puppeting registration the homeserver loads covers, by name, as
	// when the platform did not load the one of the allowlist's last change; all of them otherwise.
	readonly doublePuppetUsers?: readonly string[];
}

export interface InternalUser {
	readonly matrix: TestMatrixUser;
	readonly entry: AllowlistedUser;
}

export interface Stack {
	readonly homeserverUrl: string;
	readonly databaseUrl: string;
	readonly botUserId: string;
	// The token the bridge calls the homeserver with, for tests that act as one of its ghosts.
	readonly appserviceToken: string;
	// The double-puppeting registration's token, for tests that check whom it lets the bridge act as.
	readonly doublePuppetToken: string;
	// The stack's bridge: after startBridgeAgain, the new process, so a test reads it again rather
	// than keep the one before.
	readonly bridge: RunningBridge;
	readonly logGuard: LogGuard;
	readonly teams: TestTeams;
	readonly simulator: SimulatorControl;
	// The proxy between the bridge and the homeserver, when the options ask for one.
	readonly homeserverProxy: HomeserverProxy | null;
	// The fake Sentry that gets the bridge's error reports, when the options ask for one.
	readonly sentry: FakeSentry | null;
	registerUser(name: string): Promise<TestMatrixUser>;
	// Registers the Matrix account of an internal user of the options.
	registerInternalUser(name: string): Promise<InternalUser>;
	// A direct chat between the user and the bridge bot, once the bot has joined it.
	openDirectChat(user: TestMatrixUser): Promise<string>;
	// The bridge bot's first message in the room.
	waitForAnswer(user: TestMatrixUser, roomId: string): Promise<TimelineMessage>;
	putTransaction(
		transactionId: string,
		events: readonly object[],
		token?: string | null
	): Promise<number>;
	// Another bridge process on the same homeserver, with its own ports; the stack stops it.
	startExtraBridge(overrides: ServiceEnv): Promise<RunningBridge>;
	// Stops the stack's bridge as a SIGTERM does, and gives its exit code.
	stopBridge(): Promise<number | null>;
	// Starts the stopped bridge again, on its ports, with what its simulator held as it stopped, and
	// the settings given over the stack's, as a bridge admin who changed its allowlist does.
	startBridgeAgain(overrides?: ServiceEnv): Promise<void>;
	findLogViolations(): string[];
	stop(): Promise<void>;
}

// The bridge as a black box: its own database, a disposable Synapse loading the registration the
// bridge produced from its configuration, and the bridge process itself.
export async function startStack(options: StackOptions = {}): Promise<Stack> {
	const logGuard = new LogGuard();
	const teams = makeTestTeams(options.internalUsers ?? [], logGuard.makeCanary());
	const httpPort = await findFreePort();
	const registrationEnv = {
		HOMESERVER_NAME: SERVER_NAME,
		APPSERVICE_ID: 'teams-connect-test',
		APPSERVICE_URL: `http://${HOST_FROM_CONTAINERS}:${httpPort}`,
		APPSERVICE_AS_TOKEN: makeToken(),
		APPSERVICE_HS_TOKEN: makeToken(),
		DOUBLE_PUPPET_AS_TOKEN: makeToken(),
		BOT_LOCALPART
	};
	const { doublePuppetUsers } = options;
	const covered =
		doublePuppetUsers === undefined
			? teams
			: {
					...teams,
					allowlist: teams.allowlist.filter(({ name }) => doublePuppetUsers.includes(name))
				};
	const synapse = await startSynapse(
		{
			main: await runRegistrationCli(registrationEnv),
			doublePuppet: await runRegistrationCli(
				{ ...registrationEnv, ...makeTeamsEnv(covered) },
				'double-puppet'
			)
		},
		options.maxUploadSize === undefined ? {} : { maxUploadSize: options.maxUploadSize }
	);
	const homeserverProxy =
		options.homeserverProxy === true ? await startHomeserverProxy(synapse.url) : null;
	const sentry = options.sentry === true ? await startFakeSentry() : null;
	const stateDirectory = await mkdtemp(join(tmpdir(), 'ttc-simulator-'));
	const env = {
		...registrationEnv,
		DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
		HOMESERVER_URL: homeserverProxy?.url ?? synapse.url,
		HTTP_HOST: LISTEN_HOST_FOR_CONTAINERS,
		LOG_LEVEL: 'debug',
		SIMULATOR_STATE_FILE: join(stateDirectory, 'state'),
		...(sentry === null ? {} : { SENTRY_DSN: sentry.dsn }),
		...makeTeamsEnv(teams),
		...options.env
	};
	const bridges: RunningBridge[] = [];
	const startTracked = (overrides: ServiceEnv, ports: BridgePorts): RunningBridge => {
		const running = startBridgeOn({ ...env, ...overrides }, ports);
		bridges.push(running);
		return running;
	};
	const waitForReady = (running: RunningBridge): Promise<void> =>
		waitUntil(() => checkReadiness(running.httpUrl), 'the bridge to be ready', {
			timeoutMs: 60_000
		});
	let bridge = startTracked({}, await findBridgePorts(httpPort));
	await waitForReady(bridge);
	const botUserId = `@${BOT_LOCALPART}:${SERVER_NAME}`;

	return {
		homeserverUrl: synapse.url,
		databaseUrl: env.DATABASE_URL,
		botUserId,
		appserviceToken: registrationEnv.APPSERVICE_AS_TOKEN,
		doublePuppetToken: registrationEnv.DOUBLE_PUPPET_AS_TOKEN,
		get bridge() {
			return bridge;
		},
		logGuard,
		teams,
		simulator: new SimulatorControl(bridge.simulatorUrl),
		homeserverProxy,
		sentry,
		registerUser: (name) => TestMatrixUser.register(synapse.url, name),
		registerInternalUser: async (name) => {
			const entry = teams.allowlist.find((candidate) => candidate.name === name);
			if (entry === undefined) throw new Error(`${name} is not an internal user of the stack`);
			return { matrix: await TestMatrixUser.registerAs(synapse.url, entry.localpart), entry };
		},
		openDirectChat: async (user) => {
			const roomId = await user.createDirectChat(botUserId);
			await waitUntil(
				async () => (await user.fetchMembership(roomId, botUserId)) === 'join',
				'the bridge bot to join'
			);
			return roomId;
		},
		waitForAnswer: (user, roomId) =>
			waitForValue(
				async () => (await user.fetchMessages(roomId, botUserId))[0] ?? null,
				'the answer of the bridge bot'
			),
		putTransaction: (transactionId, events, token = registrationEnv.APPSERVICE_HS_TOKEN) =>
			putTransaction(bridge.httpUrl, transactionId, events, token),
		// An extra process plays Teams in its own memory: it neither takes up nor overwrites what the
		// stack's bridge keeps.
		startExtraBridge: async (overrides) =>
			startTracked(
				{ SIMULATOR_STATE_FILE: '', ...overrides },
				await findBridgePorts(await findFreePort())
			),
		stopBridge: () => bridge.process.stop(),
		startBridgeAgain: async (overrides = {}) => {
			if (bridge.process.exitCode === null) throw new Error('The bridge has not stopped');
			bridge = startTracked(overrides, bridge.ports);
			await waitForReady(bridge);
		},
		findLogViolations: () => bridges.flatMap((running) => logGuard.findViolations(running.process)),
		stop: async () => {
			const exitCodes = await Promise.all(bridges.map((running) => running.process.stop()));
			await rm(stateDirectory, { recursive: true, force: true });
			await homeserverProxy?.close();
			await sentry?.close();
			await synapse.remove();
			if (exitCodes.some((code) => code !== 0)) {
				const lines = bridges.flatMap((running, index) => [
					`Bridge ${index + 1}, ${running.process.describeExit()}:`,
					...findLinesAroundStop(running.process.stdout),
					...running.process.stderr.slice(-STDERR_LINES)
				]);
				throw new Error(
					`A bridge stopped with an exit code other than 0: ${exitCodes.map(String).join(', ')}\n${lines.join('\n')}`
				);
			}
		}
	};
}

// The lines from shortly before the bridge's stop on, or its last ones when it ended without one.
function findLinesAroundStop(stdout: readonly string[]): readonly string[] {
	const stopAt = stdout.findIndex((line) => line.includes('"msg":"bridge stopping"'));
	return stdout.slice(Math.max(0, (stopAt === -1 ? stdout.length : stopAt) - LINES_BEFORE_STOP));
}

// Starts one stack for the test file, stops it after the file, and checks the bridges' logs after
// each test.
export function useStack(options: StackOptions = {}): () => Stack {
	let stack: Stack | null = null;
	beforeAll(async () => {
		stack = await startStack(options);
	});
	afterAll(async () => {
		await stack?.stop();
	});
	afterEach(() => {
		if (stack !== null) expect(stack.findLogViolations()).toEqual([]);
	});
	return () => {
		if (stack === null) throw new Error('The stack did not start');
		return stack;
	};
}

// The proxy between the bridge and the homeserver of a stack whose options ask for one.
export function getHomeserverProxy(running: Stack): HomeserverProxy {
	if (running.homeserverProxy === null) throw new Error('The stack has no homeserver proxy');
	return running.homeserverProxy;
}

// The fake Sentry of a stack whose options ask for one.
export function getSentry(running: Stack): FakeSentry {
	if (running.sentry === null) throw new Error('The stack has no fake Sentry');
	return running.sentry;
}

// Plays the homeserver: sends a transaction to the bridge with the given token, if any.
export async function putTransaction(
	httpUrl: string,
	transactionId: string,
	events: readonly object[],
	token: string | null
): Promise<number> {
	const path = `/_matrix/app/v1/transactions/${encodeURIComponent(transactionId)}`;
	const response = await fetch(`${httpUrl}${path}`, {
		method: 'PUT',
		headers: {
			'content-type': 'application/json',
			...(token === null ? {} : { authorization: `Bearer ${token}` })
		},
		body: JSON.stringify({ events })
	});
	return response.status;
}

export async function isReady(httpUrl: string): Promise<boolean> {
	return (await fetchStatus(`${httpUrl}/health/ready`)) === 200;
}

// Whether the service is ready, for a wait at its start: its readiness answer, which names the
// checks that fail, or a request it does not answer, becomes the error that a wait that times out
// gives as its cause.
export async function checkReadiness(httpUrl: string): Promise<boolean> {
	const response = await fetch(`${httpUrl}/health/ready`);
	if (response.status === 200) return true;
	throw new Error(`Not ready, answering ${response.status}: ${await response.text()}`);
}

export async function isLive(httpUrl: string): Promise<boolean> {
	return (await fetchStatus(`${httpUrl}/health/live`)) === 200;
}

// The readiness answer of a stopping service, once its stop began and before its HTTP server
// closed. The polls are short against the calls in flight that the stop waits for.
export async function waitForStoppingReadiness(httpUrl: string): Promise<object> {
	return waitForValue(
		async () => {
			try {
				const response = await fetch(`${httpUrl}/health/ready`);
				const report: unknown = await response.json();
				return response.status === 503 && typeof report === 'object' ? report : null;
			} catch {
				return null;
			}
		},
		'the stopping service to answer not ready',
		{ intervalMs: 50 }
	);
}

export async function fetchStatus(url: string): Promise<number | null> {
	try {
		return (await fetch(url)).status;
	} catch {
		return null;
	}
}
