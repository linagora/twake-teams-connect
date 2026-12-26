import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, inject } from 'vitest';
import { z } from 'zod';

import type {
	ActivityNotificationFault,
	InstalledActivityType,
	TeamsTokenRequest
} from '../../src/notification-service/product/simulator.js';
import { LogGuard, parseLogLines, type CapturedOutput, type LogLine } from './log-guard.js';
import { TestMatrixUser } from './matrix-user.js';
import { createDatabase } from './postgres.js';
import {
	findFreePort,
	findLastOutput,
	startServiceProcess,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';
import { waitForServiceReady } from './stack.js';
import {
	HOST_FROM_CONTAINERS,
	LISTEN_HOST_FOR_CONTAINERS,
	SERVER_NAME,
	startSynapse,
	type Synapse
} from './synapse.js';

// The Twake Chat web client's origin in the tests, the only one the pairing route answers.
export const TWAKE_CHAT_ORIGIN = 'https://chat.twake.test';

// A service started apart took up to 20 seconds to turn ready on a loaded machine.
export const SERVICE_START_WAIT = { timeoutMs: 60_000 };

const SERVICE_STOP_MESSAGE = 'notification service stopping';

const invalidEnvironmentLine = z.object({
	level: z.literal('fatal'),
	invalidSettings: z.array(z.object({ key: z.string(), problem: z.string() }))
});
const issuedTokens = z.object({
	tokens: z.array(z.object({ tenantId: z.string(), token: z.string() }))
});
const issuedTeamsToken = z.object({ token: z.string() });
// The request is read whole, so that a test compares it with the one spec #188 gives, and its link,
// type, texts and chain typed, so that a test reads what the Teams colleague sees.
const receivedActivityNotifications = z.object({
	activityNotifications: z.array(
		z.object({
			tenantId: z.string(),
			teamsUserId: z.string(),
			request: z.looseObject({
				topic: z.looseObject({ webUrl: z.string() }),
				activityType: z.string(),
				previewText: z.looseObject({ content: z.string() }),
				templateParameters: z.array(z.looseObject({ name: z.string(), value: z.string() })),
				chainId: z.number().int().nonnegative()
			})
		})
	)
});
const activityNotificationAttempts = z.object({
	attempts: z.array(
		z.object({
			tenantId: z.string(),
			teamsUserId: z.string(),
			fault: z.string().nullable(),
			at: z.number()
		})
	)
});

export interface InvalidSetting {
	readonly key: string;
	readonly problem: string;
}

// An app-only token the simulator issued, and the tenant at whose authority it was asked.
export type IssuedToken = z.infer<typeof issuedTokens>['tokens'][number];

// An activity notification Microsoft received: its recipient, and the request sent for them.
export type ReceivedActivityNotification = z.infer<
	typeof receivedActivityNotifications
>['activityNotifications'][number];

// Each time the service sent Microsoft an activity notification: to whom, the fault that befell it,
// if any, and when, in milliseconds since the epoch.
export type ActivityNotificationAttempt = z.infer<
	typeof activityNotificationAttempts
>['attempts'][number];

// A Teams single sign-on token as the simulator signs one, for the Teams user, by default valid in
// every way: v2.0, issued in the home tenant for the Teams app's Microsoft Entra app, unexpired,
// with the scope the tab asks for, and signed with Microsoft's key. Each option spoils one check.
export type TeamsTokenOptions = TeamsTokenRequest;

export interface RunningNotificationService {
	readonly process: ServiceProcess;
	readonly httpUrl: string;
	readonly metricsUrl: string;
	readonly simulatorUrl: string;
	// The URL the homeserver calls the service's push gateway at, as the service gives it.
	readonly pushGatewayUrl: string;
	readonly simulator: TeamsAppSimulatorControl;
}

// A disposable homeserver for a test file, without the bridge.
export interface TestHomeserver {
	readonly url: string;
	registerUser(name: string): Promise<TestMatrixUser>;
}

// The notification services a test starts, which it stops after the test: each must end with exit
// code 0, and no line they logged may hold a canary of the test's.
export interface NotificationServices {
	readonly logGuard: LogGuard;
	// A notification service on the simulator, on a database of its own unless the overrides name
	// one.
	start(overrides?: ServiceEnv): Promise<RunningNotificationService>;
}

// The notification service of Lot 6 (#188), from its sources, as the bridge runs.
export function startNotificationServiceProcess(env: ServiceEnv): ServiceProcess {
	return startServiceProcess('src/notification-service/main.ts', env);
}

// The settings a service stopped on at startup, by key, or null when it logged no such list.
export function findInvalidSettings(output: CapturedOutput): InvalidSetting[] | null {
	return findInvalidSettingsInLog(output.stdout);
}

// The same, in the log lines of a command, which logs on its standard error.
export function findInvalidSettingsInLog(lines: readonly string[]): InvalidSetting[] | null {
	for (const line of lines) {
		const parsed = invalidEnvironmentLine.safeParse(parseJson(line));
		if (parsed.success) {
			return [...parsed.data.invalidSettings].sort((a, b) => a.key.localeCompare(b.key));
		}
	}
	return null;
}

export function useNotificationServices(): () => NotificationServices {
	let services: NotificationServices | null = null;
	let running: RunningNotificationService[] = [];
	beforeEach(() => {
		const logGuard = new LogGuard();
		running = [];
		services = {
			logGuard,
			start: async (overrides = {}) => {
				const env = {
					DATABASE_URL:
						overrides['DATABASE_URL'] ?? (await createDatabase(inject('postgresAdminUrl'))),
					TEAMS_ADAPTER: 'simulator',
					HOME_TENANT_ID: randomUUID(),
					TEAMS_APP_CATALOG_ID: randomUUID(),
					MICROSOFT_CLIENT_ID: randomUUID(),
					MICROSOFT_CLIENT_SECRET: logGuard.makeCanary(),
					// A test that pairs names its file's homeserver; no other calls it.
					HOMESERVER_URL: 'http://homeserver.invalid',
					HOMESERVER_NAME: SERVER_NAME,
					TWAKE_CHAT_URL: `${TWAKE_CHAT_ORIGIN}/`,
					// The homeserver, in its container, pushes to the push gateway on the host.
					HTTP_HOST: LISTEN_HOST_FOR_CONTAINERS,
					LOG_LEVEL: 'debug',
					...overrides
				};
				const service = await startNotificationService(env);
				running.push(service);
				return service;
			}
		};
	});
	afterEach(async () => {
		const exitCodes = await Promise.all(running.map((service) => service.process.stop()));
		// A service logs why it ends with another exit code than 0, as a step of its stop past the
		// deadline, which only its lines, carrying ids alone, tell.
		const ended = running.flatMap((service, index) =>
			exitCodes[index] === 0
				? []
				: [
						`Notification service ${index + 1}, ${service.process.describeExit()}:`,
						...findLastOutput(service.process, SERVICE_STOP_MESSAGE)
					]
		);
		if (ended.length > 0) {
			throw new Error(
				`A notification service stopped with an exit code other than 0\n${ended.join('\n')}`
			);
		}
		const logGuard = services?.logGuard ?? new LogGuard();
		expect(running.flatMap((service) => logGuard.findViolations(service.process))).toEqual([]);
	});
	return () => {
		if (services === null) throw new Error('No test is running');
		return services;
	};
}

// Starts a disposable homeserver for the test file, and removes it after the file.
export function useHomeserver(): () => TestHomeserver {
	let synapse: Synapse | null = null;
	beforeAll(async () => {
		synapse = await startSynapse({
			main: makeIdleRegistration('idle-main'),
			doublePuppet: makeIdleRegistration('idle-double-puppet')
		});
	});
	afterAll(async () => {
		await synapse?.remove();
	});
	return () => {
		if (synapse === null) throw new Error('The homeserver did not start');
		const { url } = synapse;
		return { url, registerUser: (name) => TestMatrixUser.register(url, name) };
	};
}

// A notification service on the homeserver, once it is ready.
export async function startReadyService(
	services: NotificationServices,
	homeserver: TestHomeserver,
	overrides: ServiceEnv = {}
): Promise<RunningNotificationService> {
	const service = await services.start({ HOMESERVER_URL: homeserver.url, ...overrides });
	await waitForServiceReady(service.process, service.httpUrl, {
		description: 'the service to be ready',
		stopMessage: SERVICE_STOP_MESSAGE,
		...SERVICE_START_WAIT
	});
	return service;
}

// The service's log lines with this message.
export function listLogLines(service: RunningNotificationService, message: string): LogLine[] {
	return parseLogLines(service.process).filter((line) => line['msg'] === message);
}

// dev/synapse/homeserver.yaml names two registrations; one whose URL is null gets no transaction.
function makeIdleRegistration(id: string): string {
	return [
		`id: ${id}`,
		'url: null',
		`as_token: ${randomUUID()}`,
		`hs_token: ${randomUUID()}`,
		`sender_localpart: ${id}`,
		'namespaces:',
		'  users: []',
		'  aliases: []',
		'  rooms: []',
		''
	].join('\n');
}

async function startNotificationService(env: ServiceEnv): Promise<RunningNotificationService> {
	const ports = { http: await findFreePort(), metrics: await findFreePort() };
	const simulatorPort = await findFreePort();
	const simulatorUrl = `http://127.0.0.1:${simulatorPort}`;
	const pushGatewayUrl =
		env['PUSH_GATEWAY_URL'] ??
		`http://${HOST_FROM_CONTAINERS}:${ports.http}/_matrix/push/v1/notify`;
	return {
		process: startNotificationServiceProcess({
			...env,
			PUSH_GATEWAY_URL: pushGatewayUrl,
			HTTP_PORT: String(ports.http),
			METRICS_PORT: String(ports.metrics),
			SIMULATOR_PORT: String(simulatorPort)
		}),
		httpUrl: `http://127.0.0.1:${ports.http}`,
		metricsUrl: `http://127.0.0.1:${ports.metrics}`,
		simulatorUrl,
		pushGatewayUrl,
		simulator: new TeamsAppSimulatorControl(simulatorUrl)
	};
}

// The control surface of the simulator that plays Microsoft for the notification service.
export class TeamsAppSimulatorControl {
	readonly #url: string;

	constructor(url: string) {
		this.#url = url;
	}

	// Whether Microsoft answers at all.
	async setHealthy(healthy: boolean): Promise<void> {
		await this.#send('PUT', '/_control/health', { healthy });
	}

	// Whether the token endpoint rejects the Teams app's credentials, as when its secret expired.
	async setClientRejected(rejected: boolean): Promise<void> {
		await this.#send('PUT', '/_control/client-rejected', { rejected });
	}

	// The tenants where the Teams app has no presence, so that Microsoft gives it no token there.
	async setTenantsWithoutApp(tenantIds: readonly string[]): Promise<void> {
		await this.#send('PUT', '/_control/tenants-without-app', { tenantIds });
	}

	// How long Microsoft takes to answer each activity notification from now on, once it took it: for
	// the home tenant alone, when a test names one.
	async setDelay(ms: number, tenantId: string | null = null): Promise<void> {
		await this.#send('PUT', '/_control/delay', { ms, tenantId });
	}

	// The faults that befall the next activity notifications, one each, in their order.
	async scriptFaults(faults: readonly ActivityNotificationFault[]): Promise<void> {
		await this.#send('POST', '/_control/faults', { faults });
	}

	// The activity types that the package installed for the Teams colleagues declares, in place of
	// those of the package that this version writes.
	async setInstalledActivityTypes(activityTypes: readonly InstalledActivityType[]): Promise<void> {
		await this.#send('PUT', '/_control/installed-activity-types', { activityTypes });
	}

	// How long the app-only tokens the token endpoint issues from now on last.
	async setTokenLifetime(seconds: number): Promise<void> {
		await this.#send('PUT', '/_control/token-lifetime', { seconds });
	}

	async listIssuedTokens(): Promise<IssuedToken[]> {
		const response = await fetch(`${this.#url}/_control/tokens`);
		if (!response.ok) throw new Error(`GET /_control/tokens answered ${response.status}`);
		return issuedTokens.parse(await response.json()).tokens;
	}

	// A single sign-on token, as Teams gets one for the tab of the Teams user.
	async issueTeamsToken(options: TeamsTokenOptions): Promise<string> {
		const response = await fetch(`${this.#url}/_control/teams-tokens`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(options)
		});
		if (!response.ok) throw new Error(`POST /_control/teams-tokens answered ${response.status}`);
		return issuedTeamsToken.parse(await response.json()).token;
	}

	// The activity notifications Microsoft received, in their order.
	async listActivityNotifications(): Promise<ReceivedActivityNotification[]> {
		return this.#fetchActivityNotifications('/_control/activity-notifications');
	}

	// What the Teams colleagues' activity feeds hold, as the simulator plays an override: one of a
	// chain in the place of the one before it.
	async listActivityFeed(): Promise<ReceivedActivityNotification[]> {
		return this.#fetchActivityNotifications('/_control/activity-feed');
	}

	async listAttempts(): Promise<ActivityNotificationAttempt[]> {
		const path = '/_control/activity-notification-attempts';
		const response = await fetch(`${this.#url}${path}`);
		if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
		return activityNotificationAttempts.parse(await response.json()).attempts;
	}

	async #fetchActivityNotifications(path: string): Promise<ReceivedActivityNotification[]> {
		const response = await fetch(`${this.#url}${path}`);
		if (!response.ok) throw new Error(`GET ${path} answered ${response.status}`);
		return receivedActivityNotifications.parse(await response.json()).activityNotifications;
	}

	async #send(method: string, path: string, body: object): Promise<void> {
		const response = await fetch(`${this.#url}${path}`, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (!response.ok) throw new Error(`${method} ${path} answered ${response.status}`);
	}
}

function parseJson(line: string): unknown {
	try {
		return JSON.parse(line);
	} catch {
		return null;
	}
}
