import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, inject } from 'vitest';
import { z } from 'zod';

import { LogGuard, type CapturedOutput } from './log-guard.js';
import { createDatabase } from './postgres.js';
import {
	findFreePort,
	startServiceProcess,
	type ServiceEnv,
	type ServiceProcess
} from './service-process.js';

const invalidEnvironmentLine = z.object({
	level: z.literal('fatal'),
	invalidSettings: z.array(z.object({ key: z.string(), problem: z.string() }))
});
const issuedTokens = z.object({
	tokens: z.array(z.object({ tenantId: z.string(), token: z.string() }))
});

export interface InvalidSetting {
	readonly key: string;
	readonly problem: string;
}

// An app-only token the simulator issued, and the tenant at whose authority it was asked.
export type IssuedToken = z.infer<typeof issuedTokens>['tokens'][number];

export interface RunningNotificationService {
	readonly process: ServiceProcess;
	readonly httpUrl: string;
	readonly metricsUrl: string;
	readonly simulatorUrl: string;
	readonly simulator: TeamsAppSimulatorControl;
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
	for (const line of output.stdout) {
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
					MICROSOFT_CLIENT_ID: randomUUID(),
					MICROSOFT_CLIENT_SECRET: logGuard.makeCanary(),
					HTTP_HOST: '127.0.0.1',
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
		expect(exitCodes.filter((code) => code !== 0)).toEqual([]);
		const logGuard = services?.logGuard ?? new LogGuard();
		expect(running.flatMap((service) => logGuard.findViolations(service.process))).toEqual([]);
	});
	return () => {
		if (services === null) throw new Error('No test is running');
		return services;
	};
}

async function startNotificationService(env: ServiceEnv): Promise<RunningNotificationService> {
	const ports = { http: await findFreePort(), metrics: await findFreePort() };
	const simulatorPort = await findFreePort();
	const simulatorUrl = `http://127.0.0.1:${simulatorPort}`;
	return {
		process: startNotificationServiceProcess({
			...env,
			HTTP_PORT: String(ports.http),
			METRICS_PORT: String(ports.metrics),
			SIMULATOR_PORT: String(simulatorPort)
		}),
		httpUrl: `http://127.0.0.1:${ports.http}`,
		metricsUrl: `http://127.0.0.1:${ports.metrics}`,
		simulatorUrl,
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

	// How long the app-only tokens the token endpoint issues from now on last.
	async setTokenLifetime(seconds: number): Promise<void> {
		await this.#send('PUT', '/_control/token-lifetime', { seconds });
	}

	async listIssuedTokens(): Promise<IssuedToken[]> {
		const response = await fetch(`${this.#url}/_control/tokens`);
		if (!response.ok) throw new Error(`GET /_control/tokens answered ${response.status}`);
		return issuedTokens.parse(await response.json()).tokens;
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
