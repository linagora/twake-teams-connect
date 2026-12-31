import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, expect, inject } from 'vitest';

import { DEFAULT_LANGUAGE, findLanguage, type Language } from '../../src/i18n/languages.js';
import {
	findBridgePorts,
	makeToken,
	runRegistrationCli,
	startBridgeOn,
	type BridgePorts,
	type RunningBridge
} from './bridge-process.js';
import { startFakeSentry, type FakeSentry } from './fake-sentry.js';
import { startFakeTwakeChat, type FakeTwakeChat } from './fake-twake-chat.js';
import {
	startHomeserverProxy,
	type CommonSettings,
	type HomeserverProxy
} from './homeserver-proxy.js';
import { LogGuard, type CapturedOutput } from './log-guard.js';
import { TestMatrixUser, type TimelineMessage } from './matrix-user.js';
import { createDatabase } from './postgres.js';
import {
	callService,
	findFreePort,
	findLastOutput,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';
import { SimulatorControl } from './simulator.js';
import {
	HOST_FROM_CONTAINERS,
	LISTEN_HOST_FOR_CONTAINERS,
	SERVER_NAME,
	startSynapse
} from './synapse.js';
import { makeTeamsEnv, makeTestTeams, type AllowlistedUser, type TestTeams } from './teams.js';
import { waitForValue, waitUntil, type WaitOptions } from './wait.js';

const BOT_LOCALPART = 'teamsbot';
const BRIDGE_STOP_MESSAGE = 'bridge stopping';
// A readiness request that gets no answer in this time fails, and the wait asks again: a process
// that took the service's port and never answers would otherwise hold the wait to its end.
const READINESS_REQUEST_TIMEOUT_MS = 5_000;

export interface StackOptions {
	// The internal users on the bridge's allowlist, by name: each may link an account in the home
	// tenant and a guest account in the partner tenant.
	readonly internalUsers?: readonly string[];
	readonly env?: ServiceEnv;
	// The homeserver's max_upload_size, in Synapse's notation; its default otherwise.
	readonly maxUploadSize?: string;
	// Whether the bridge reaches the homeserver through a proxy whose faults a test sets.
	readonly homeserverProxy?: boolean;
	// Whether the homeserver is one of Twake Chat, whose well-known names the organization's Twake
	// Chat server, here a fake that keeps each person's language, and the bridge asks it, as the
	// platform has it do. It comes with the proxy that answers the well-known.
	readonly twakeChat?: boolean;
	// What that well-known says of the common settings, where a person chooses their language: on,
	// unless the options say off, or that it says nothing of them.
	readonly twakeChatCommonSettings?: CommonSettings;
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
	// The language the options give the bridge, French when they give none, in which the bot writes
	// to a person the bridge knows no language of.
	readonly bridgeLanguage: Language;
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
	// The fake Twake Chat server the homeserver's well-known names, when the options ask for one.
	readonly twakeChat: FakeTwakeChat | null;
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
	// Ends the stack's bridge at once, as the system ends a process that takes too much memory, or
	// that a liveness probe finds stuck: none of its stop's steps runs, so that its simulator does not
	// save what it held, and the stack's stop does not take the end for a failure.
	killBridge(): Promise<void>;
	// Starts the stopped or killed bridge again, on its ports, with what its simulator held as it
	// stopped, and the settings given over the stack's, as a bridge admin who changed its allowlist
	// does.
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
		options.homeserverProxy === true || options.twakeChat === true
			? await startHomeserverProxy(synapse.url)
			: null;
	const twakeChat = options.twakeChat === true ? await startFakeTwakeChat(synapse.url) : null;
	homeserverProxy?.setTwakeServer(twakeChat?.url ?? null, options.twakeChatCommonSettings);
	const sentry = options.sentry === true ? await startFakeSentry() : null;
	const stateDirectory = await mkdtemp(join(tmpdir(), 'ttc-simulator-'));
	const env = {
		...registrationEnv,
		DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
		HOMESERVER_URL: homeserverProxy?.url ?? synapse.url,
		HTTP_HOST: LISTEN_HOST_FOR_CONTAINERS,
		LOG_LEVEL: 'debug',
		SIMULATOR_STATE_FILE: join(stateDirectory, 'state'),
		...(twakeChat === null ? {} : { PERSON_LANGUAGES_FROM_TWAKE_CHAT: 'true' }),
		...(sentry === null ? {} : { SENTRY_DSN: sentry.dsn }),
		...makeTeamsEnv(teams),
		...options.env
	};
	const bridges: RunningBridge[] = [];
	const killedBridges = new Set<RunningBridge>();
	const startTracked = (overrides: ServiceEnv, ports: BridgePorts): RunningBridge => {
		const running = startBridgeOn({ ...env, ...overrides }, ports);
		bridges.push(running);
		return running;
	};
	const waitForReady = (running: RunningBridge): Promise<void> =>
		waitForServiceReady(running.process, running.httpUrl, {
			description: 'the bridge to be ready',
			stopMessage: BRIDGE_STOP_MESSAGE,
			timeoutMs: 60_000
		});
	// Gives back what the stack started, its bridges first, and tells their exit codes.
	const release = async (): Promise<(number | null)[]> => {
		const exitCodes = await Promise.all(bridges.map((running) => running.process.stop()));
		await rm(stateDirectory, { recursive: true, force: true });
		await twakeChat?.close();
		await homeserverProxy?.close();
		await sentry?.close();
		await synapse.remove();
		return exitCodes;
	};
	let bridge = startTracked({}, await findBridgePorts(httpPort));
	try {
		await waitForReady(bridge);
	} catch (error: unknown) {
		// No stop comes for a stack that did not start: it gives back at once what it started, its
		// homeserver's container among them, which would otherwise stay up on the machine.
		await release();
		throw error;
	}
	const botUserId = `@${BOT_LOCALPART}:${SERVER_NAME}`;

	return {
		homeserverUrl: synapse.url,
		databaseUrl: env.DATABASE_URL,
		botUserId,
		bridgeLanguage: findLanguage(options.env?.BRIDGE_LANGUAGE ?? '') ?? DEFAULT_LANGUAGE,
		appserviceToken: registrationEnv.APPSERVICE_AS_TOKEN,
		doublePuppetToken: registrationEnv.DOUBLE_PUPPET_AS_TOKEN,
		get bridge() {
			return bridge;
		},
		logGuard,
		teams,
		simulator: new SimulatorControl(bridge.simulatorUrl),
		homeserverProxy,
		twakeChat,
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
		killBridge: async () => {
			killedBridges.add(bridge);
			bridge.process.kill();
			await bridge.process.waitForExit();
		},
		startBridgeAgain: async (overrides = {}) => {
			if (!bridge.process.hasEnded()) throw new Error('The bridge has not stopped');
			bridge = startTracked(overrides, bridge.ports);
			await waitForReady(bridge);
		},
		findLogViolations: () =>
			bridges.flatMap((running) =>
				logGuard.findViolations(
					killedBridges.has(running) ? dropCutLine(running.process) : running.process
				)
			),
		stop: async () => {
			const exitCodes = await release();
			// A bridge the test killed has no exit code, which is no failure.
			const stopped = bridges.flatMap((running, index) =>
				killedBridges.has(running) ? [] : [exitCodes[index]]
			);
			if (stopped.some((code) => code !== 0)) {
				const lines = bridges.flatMap((running, index) => [
					`Bridge ${index + 1}, ${running.process.describeExit()}:`,
					...findLastOutput(running.process, BRIDGE_STOP_MESSAGE)
				]);
				throw new Error(
					`A bridge stopped with an exit code other than 0: ${exitCodes.map(String).join(', ')}\n${lines.join('\n')}`
				);
			}
		}
	};
}

// What a killed process wrote, but for its last line when a kill cut it short, which is no log line.
function dropCutLine(output: CapturedOutput): CapturedOutput {
	const last = output.stdout.at(-1);
	if (last === undefined) return output;
	try {
		JSON.parse(last);
		return output;
	} catch {
		return { stdout: output.stdout.slice(0, -1), stderr: output.stderr };
	}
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

// The fake Twake Chat server of a stack whose options ask for one.
export function getTwakeChat(running: Stack): FakeTwakeChat {
	if (running.twakeChat === null) throw new Error('The stack has no fake Twake Chat server');
	return running.twakeChat;
}

// The application service's tokens are for the homeserver alone, and the sessions of the bridge bot
// for the Twake Chat server: no line of the bridge's logs holds one. A session joins the canaries
// once the server received it, before the logs of the test are checked.
export function hideTwakeChatTokens(stack: () => Stack): void {
	beforeAll(() => {
		stack().logGuard.addCanary(stack().appserviceToken);
		stack().logGuard.addCanary(stack().doublePuppetToken);
	});
	afterEach(() => {
		for (const token of getTwakeChat(stack()).receivedTokens) stack().logGuard.addCanary(token);
	});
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
	const response = await callService(`${httpUrl}${path}`, {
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
	const response = await fetch(`${httpUrl}/health/ready`, {
		signal: AbortSignal.timeout(READINESS_REQUEST_TIMEOUT_MS)
	});
	if (response.status === 200) return true;
	throw new Error(`Not ready, answering ${response.status}: ${await response.text()}`);
}

export interface ServiceReadyWait extends WaitOptions {
	// What the wait is for, as "Timed out waiting for …" names it.
	readonly description: string;
	// The log message by which the service says it begins to stop.
	readonly stopMessage: string;
}

// Waits for a service to answer ready. One that ends meanwhile, as when it fails to start, fails
// the wait at once, with how it ended and the lines it wrote last, which tell why, where the wait
// would otherwise poll a port no one answers until its time is over.
export async function waitForServiceReady(
	service: ServiceProcess,
	httpUrl: string,
	wait: ServiceReadyWait
): Promise<void> {
	await waitUntil(
		async () => service.hasEnded() || (await checkReadiness(httpUrl)),
		wait.description,
		wait
	);
	if (!service.hasEnded()) return;
	await service.waitForExit();
	const lines = [
		`Stopped waiting for ${wait.description}: the process ended, ${service.describeExit()}:`,
		...findLastOutput(service, wait.stopMessage)
	];
	throw new Error(lines.join('\n'));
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
