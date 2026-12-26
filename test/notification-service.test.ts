import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, inject, it } from 'vitest';

import { makeStandaloneEnv, startBridge, type RunningBridge } from './harness/bridge-process.js';
import { startFakeSentry } from './harness/fake-sentry.js';
import { LogGuard, parseLogLines } from './harness/log-guard.js';
import {
	findInvalidSettings,
	listLogLines,
	SERVICE_START_WAIT,
	startNotificationServiceProcess,
	useNotificationServices,
	type InvalidSetting,
	type RunningNotificationService
} from './harness/notification-service.js';
import {
	createDatabase,
	dumpDatabase,
	readMigrationHistory,
	startPostgres
} from './harness/postgres.js';
import { findFreePort, type ServiceEnv } from './harness/service-process.js';
import { fetchStatus, isLive, isReady } from './harness/stack.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// Time for a report to reach Sentry, had the service sent one.
const SETTLING_MS = 3_000;
// Short enough to wait for a token to near its expiry.
const TOKEN_LIFETIME_SECONDS = 4;
// The name its log lines and error reports carry, its own (ADR 068).
const SERVICE_NAME = 'twake-teams-connect-notification-service';
// The settings that name the service's only home tenant, or else the tenant that registers the
// Teams app's Entra app, whose service reads its home tenants in its database (ADR 0014).
const TENANT_SETTINGS = [
	'HOME_TENANT_ID',
	'HOMESERVER_NAME',
	'HOMESERVER_URL',
	'MICROSOFT_APP_TENANT_ID'
];

async function fetchReadiness(httpUrl: string): Promise<unknown> {
	return (await fetch(`${httpUrl}/health/ready`)).json();
}

// The alerts a service raised, by its log lines: Sentry drops an event equal to the one before.
function listAlerts(service: RunningNotificationService): readonly unknown[] {
	return listLogLines(service, 'teams app credentials rejected');
}

describe('the notification service', () => {
	const services = useNotificationServices();

	it("refuses to start without its own settings, naming each missing one, and asks for none of the bridge's", async () => {
		const service = startNotificationServiceProcess({});

		expect(await service.waitForExit()).toBe(1);
		expect(findInvalidSettings(service)).toEqual(
			[
				'DATABASE_URL',
				'HOME_TENANT_ID',
				'HOMESERVER_NAME',
				'HOMESERVER_URL',
				'MICROSOFT_CLIENT_ID',
				'MICROSOFT_CLIENT_SECRET',
				'PUSH_GATEWAY_URL',
				'TEAMS_ADAPTER',
				'TEAMS_APP_CATALOG_ID',
				'TWAKE_CHAT_URL'
			].map((key) => ({
				key,
				problem:
					key === 'HOME_TENANT_ID' ? 'Neither this nor MICROSOFT_APP_TENANT_ID: set one' : 'Missing'
			}))
		);
		expect(new LogGuard().findViolations(service)).toEqual([]);
	});

	it('refuses to start on a home tenant without its homeserver, or beside the tenant that registers the app, and names them', async () => {
		const halves: readonly { env: ServiceEnv; invalid: readonly InvalidSetting[] }[] = [
			{
				env: { HOME_TENANT_ID: randomUUID() },
				invalid: [
					{ key: 'HOMESERVER_NAME', problem: 'Missing' },
					{ key: 'HOMESERVER_URL', problem: 'Missing' }
				]
			},
			{
				env: {
					HOME_TENANT_ID: randomUUID(),
					HOMESERVER_URL: 'https://matrix.sponsor.example',
					MICROSOFT_APP_TENANT_ID: randomUUID()
				},
				invalid: [
					{ key: 'HOME_TENANT_ID', problem: 'Both this and MICROSOFT_APP_TENANT_ID: set one' },
					{ key: 'HOMESERVER_URL', problem: 'Both this and MICROSOFT_APP_TENANT_ID: set one' }
				]
			}
		];

		for (const { env, invalid } of halves) {
			const service = startNotificationServiceProcess(env);
			expect(await service.waitForExit()).toBe(1);
			const named = findInvalidSettings(service) ?? [];
			expect(named.filter(({ key }) => TENANT_SETTINGS.includes(key))).toEqual(invalid);
		}
	});

	// Synapse calls an HTTP pusher's push gateway only at /_matrix/push/v1/notify (spec #188).
	it.each([
		['whose path the homeserver would not call', 'http://notification-service:8180/notify'],
		['that is none', 'notification-service']
	])('refuses to start on a push gateway URL %s, and names it', async (_what, url) => {
		const service = startNotificationServiceProcess({ PUSH_GATEWAY_URL: url });

		expect(await service.waitForExit()).toBe(1);
		expect(findInvalidSettings(service)).toContainEqual({
			key: 'PUSH_GATEWAY_URL',
			problem: url.startsWith('http') ? 'Path is not /_matrix/push/v1/notify' : 'Not an http(s) URL'
		});
	});

	it('starts on the simulator with its own settings alone, reports ready, and serves its metrics on a port of their own', async () => {
		const service = await services().start();
		await waitUntil(() => isReady(service.httpUrl), 'the service to be ready', SERVICE_START_WAIT);

		expect(await fetchStatus(`${service.httpUrl}/health/live`)).toBe(200);
		const metrics = await fetch(`${service.metricsUrl}/metrics`);
		expect(metrics.status).toBe(200);
		expect(metrics.headers.get('content-type')).toMatch(/^text\/plain/);
		expect(await metrics.text()).toContain('# TYPE process_cpu_user_seconds_total counter');
		expect(await fetchStatus(`${service.httpUrl}/metrics`)).toBe(404);
		const names = new Set(parseLogLines(service.process).map((line) => line['service']));
		expect([...names]).toEqual([SERVICE_NAME]);
	});

	it('drains on SIGTERM as the bridge does: its workers stop, then its servers close before its database, and it ends with exit code 0', async () => {
		const service = await services().start();
		await waitUntil(() => isReady(service.httpUrl), 'the service to be ready', SERVICE_START_WAIT);

		expect(await service.process.stop()).toBe(0);
		const lines = parseLogLines(service.process);
		expect(
			lines.filter((line) => line['msg'] === 'shutdown step started').map((line) => line['step'])
		).toEqual([
			'activity notifications',
			'activity notification purge',
			'http',
			'simulator',
			'metrics',
			'database',
			'sentry'
		]);
		expect(lines.at(-1)).toMatchObject({ msg: 'notification service stopped', exitCode: 0 });
	});

	it('is not ready while its database does not answer, and ready again once it does', async () => {
		const postgres = await startPostgres();
		try {
			const service = await services().start({
				DATABASE_URL: await createDatabase(postgres.adminUrl)
			});
			await waitUntil(
				() => isReady(service.httpUrl),
				'the service to be ready',
				SERVICE_START_WAIT
			);

			await postgres.container.pause();
			await waitUntil(
				async () => (await fetchStatus(`${service.httpUrl}/health/ready`)) === 503,
				'the service to turn not ready'
			);
			expect(await fetchReadiness(service.httpUrl)).toEqual({
				ready: false,
				failing: ['database']
			});

			await postgres.container.unpause();
			await waitUntil(() => isReady(service.httpUrl), 'the service to be ready again');
			expect(await service.process.stop()).toBe(0);
		} finally {
			await postgres.container.remove();
		}
	});

	it("is not ready while Microsoft rejects the Teams app's credentials, raises one alert for the whole rejection, and is ready again once they pass", async () => {
		const sentry = await startFakeSentry();
		try {
			const service = await services().start({ SENTRY_DSN: sentry.dsn });
			await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);
			await service.simulator.setClientRejected(true);

			expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
			expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
			// Microsoft not answering for a while, between two rejections, mends nothing.
			await service.simulator.setHealthy(false);
			expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
			await service.simulator.setHealthy(true);
			expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
			await waitForValue(
				async () => sentry.listErrorReports()[0] ?? null,
				'the alert of the rejected credentials'
			);
			await sleep(SETTLING_MS);
			expect(listAlerts(service)).toHaveLength(1);
			expect(sentry.listErrorReports()).toEqual([
				{ type: 'TeamsAppCredentialsRejectedError', tags: { service: SERVICE_NAME } }
			]);
			const { canaries } = services().logGuard;
			expect(canaries.filter((canary) => sentry.envelopes.join().includes(canary))).toEqual([]);

			await service.simulator.setClientRejected(false);
			expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: true, failing: [] });
		} finally {
			await sentry.close();
		}
	});

	// The token it holds still lets it send, so a rejection shows when it asks for the next one
	// (docs/decisions.md, 2026-12-16).
	it('keeps its token once Microsoft rejects the credentials, turns not ready when the token nears its expiry, and raises a new alert', async () => {
		const service = await services().start();
		await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);
		await service.simulator.setTokenLifetime(TOKEN_LIFETIME_SECONDS);
		await service.simulator.setClientRejected(true);
		expect(await isReady(service.httpUrl)).toBe(false);
		await service.simulator.setClientRejected(false);
		expect(await isReady(service.httpUrl)).toBe(true);

		await service.simulator.setClientRejected(true);
		expect(await isReady(service.httpUrl)).toBe(true);
		await waitUntil(
			async () => (await fetchStatus(`${service.httpUrl}/health/ready`)) === 503,
			'the service to turn not ready'
		);
		expect(await fetchReadiness(service.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
		expect(listAlerts(service)).toHaveLength(2);
	});

	it("asks Microsoft at the home tenant's authority for one app-only token while it lasts, for another once it nears its expiry, and neither logs nor stores them", async () => {
		const homeTenantId = randomUUID();
		const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
		const service = await services().start({
			HOME_TENANT_ID: homeTenantId,
			DATABASE_URL: databaseUrl
		});
		await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);
		await service.simulator.setTokenLifetime(TOKEN_LIFETIME_SECONDS);

		for (let check = 0; check < 3; check++) expect(await isReady(service.httpUrl)).toBe(true);
		expect(await service.simulator.listIssuedTokens()).toHaveLength(1);
		await sleep(TOKEN_LIFETIME_SECONDS * 1_000);
		expect(await isReady(service.httpUrl)).toBe(true);

		const tokens = await service.simulator.listIssuedTokens();
		expect(tokens.map((issued) => issued.tenantId)).toEqual([homeTenantId, homeTenantId]);
		const { logGuard } = services();
		for (const { token } of tokens) logGuard.addCanary(token);
		const dump = await dumpDatabase(databaseUrl);
		expect(logGuard.canaries.filter((canary) => dump.includes(canary))).toEqual([]);
	});

	// The simulator's control surface lists the tokens it issued. Were it served, it would listen
	// before the service answers its probes.
	it('serves no control surface of the simulator when it runs on Graph', async () => {
		const service = await services().start({ TEAMS_ADAPTER: 'graph' });

		await waitUntil(() => isLive(service.httpUrl), 'the service to be live', SERVICE_START_WAIT);
		expect(await fetchStatus(`${service.simulatorUrl}/_control/tokens`)).toBeNull();
	});

	// Drizzle runs only the migrations newer than the last one its table records (docs/decisions.md,
	// 2026-12-16): a history sharing the bridge's table would skip the bridge's, or its own.
	it.each(['before the bridge', 'after the bridge'] as const)(
		"migrates its own history on the bridge's database %s, and both histories end whole",
		async (order) => {
			const databaseUrl = await createDatabase(inject('postgresAdminUrl'));
			const startTheService = async (): Promise<void> => {
				const service = await services().start({ DATABASE_URL: databaseUrl });
				await waitUntil(
					() => isReady(service.httpUrl),
					'the service to be ready',
					SERVICE_START_WAIT
				);
			};
			const startTheBridge = async (): Promise<RunningBridge> => {
				const bridge = await startBridge(makeStandaloneEnv(databaseUrl), await findFreePort());
				await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live', SERVICE_START_WAIT);
				return bridge;
			};

			if (order === 'before the bridge') await startTheService();
			const bridge = await startTheBridge();
			if (order === 'after the bridge') await startTheService();

			expect(await bridge.process.stop()).toBe(0);
			expect(services().logGuard.findViolations(bridge.process)).toEqual([]);
			for (const [folder, table] of [
				['drizzle', '__drizzle_migrations'],
				['drizzle-notification-service', '__drizzle_migrations_notification_service']
			] as const) {
				const history = await readMigrationHistory(databaseUrl, folder, table);
				expect(history.listed).not.toEqual([]);
				expect(history.applied).toEqual(history.listed);
			}
		}
	);
});
