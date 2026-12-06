import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { createDatabase, endConnectionsFor, startPostgres } from './harness/postgres.js';
import { SimulatorControl } from './harness/simulator.js';
import { fetchStatus, isLive, isReady, putTransaction, useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// Long enough for each worker, which polls every second, to meet the end of its connection a few
// times.
const END_DURATION_MS = 10_000;
// A bridge started apart took up to 20 seconds to turn ready on a loaded machine.
const READY_WAIT = { timeoutMs: 60_000 };

async function fetchReadiness(httpUrl: string): Promise<unknown> {
	return (await fetch(`${httpUrl}/health/ready`)).json();
}

describe('the probes and the metrics', () => {
	const stack = useStack();

	it('answers live and ready, and serves Prometheus metrics on a port of their own', async () => {
		const { httpUrl, metricsUrl } = stack().bridge;

		expect(await fetchStatus(`${httpUrl}/health/live`)).toBe(200);
		expect(await fetchStatus(`${httpUrl}/health/ready`)).toBe(200);
		const metrics = await fetch(`${metricsUrl}/metrics`);
		expect(metrics.status).toBe(200);
		expect(metrics.headers.get('content-type')).toMatch(/^text\/plain/);
		expect(await metrics.text()).toContain(
			'# TYPE teams_connect_homeserver_transactions_total counter'
		);
		expect(await fetchStatus(`${httpUrl}/metrics`)).toBe(404);
	});

	it('is not ready while the Teams adapter fails its health check, and ready again once it passes', async () => {
		const bridge = await stack().startExtraBridge({
			DATABASE_URL: await createDatabase(inject('postgresAdminUrl'))
		});
		const simulator = new SimulatorControl(bridge.simulatorUrl);
		await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready');

		await simulator.setHealthy(false);
		expect(await fetchReadiness(bridge.httpUrl)).toEqual({ ready: false, failing: ['teams'] });
		await simulator.setHealthy(true);
		expect(await fetchReadiness(bridge.httpUrl)).toEqual({ ready: true, failing: [] });
	});

	it('is live but not ready while the homeserver refuses its token', async () => {
		const bridge = await stack().startExtraBridge({
			DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
			APPSERVICE_AS_TOKEN: makeToken()
		});

		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		expect(await fetchReadiness(bridge.httpUrl)).toEqual({ ready: false, failing: ['homeserver'] });
	});

	// The simulator's control surface mints Teams accounts. Were it served, it would listen before
	// the bridge answers its probes.
	it('serves neither the simulator sign-in pages nor its control surface when it runs on Graph', async () => {
		const bridge = await stack().startExtraBridge({
			DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
			TEAMS_ADAPTER: 'graph'
		});

		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		expect(await fetchStatus(bridge.simulatorUrl)).toBeNull();
	});

	it('is not ready while its database does not answer, and ready again once it does', async () => {
		const postgres = await startPostgres();
		try {
			const bridge = await stack().startExtraBridge({
				DATABASE_URL: await createDatabase(postgres.adminUrl)
			});
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready');

			await postgres.container.pause();
			await waitUntil(
				async () => (await fetchStatus(`${bridge.httpUrl}/health/ready`)) === 503,
				'the bridge to turn not ready'
			);
			expect(await fetchReadiness(bridge.httpUrl)).toEqual({ ready: false, failing: ['database'] });

			await postgres.container.unpause();
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready again');
			expect(await bridge.process.stop()).toBe(0);
		} finally {
			await postgres.container.remove();
		}
	});

	it('stays up while its database ends its connections again and again, in the middle of its transactions too, and is ready again afterwards', async () => {
		const postgres = await startPostgres();
		try {
			const databaseUrl = await createDatabase(postgres.adminUrl);
			const homeserverToken = makeToken();
			const bridge = await stack().startExtraBridge({
				DATABASE_URL: databaseUrl,
				APPSERVICE_HS_TOKEN: homeserverToken
			});
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready', READY_WAIT);
			const hasExited = (): boolean => bridge.process.exitCode !== null;

			let isEnding = true;
			const putting = putTransactionsWhile(
				bridge.httpUrl,
				homeserverToken,
				() => isEnding && !hasExited()
			);
			await endConnectionsFor(postgres.adminUrl, databaseUrl, {
				durationMs: END_DURATION_MS,
				shouldStop: hasExited
			});
			isEnding = false;
			const statuses = await putting;

			expect(bridge.process.exitCode).toBeNull();
			expect(statuses).toContain(500);
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready again', READY_WAIT);
			expect(await putTransaction(bridge.httpUrl, randomUUID(), [], homeserverToken)).toBe(200);
			expect(await bridge.process.stop()).toBe(0);
		} finally {
			await postgres.container.remove();
		}
	});
});

// Puts empty homeserver transactions, one after the other, while told to, and returns their
// statuses, 0 for no answer: the bridge records each in a database transaction.
async function putTransactionsWhile(
	httpUrl: string,
	token: string,
	shouldGoOn: () => boolean
): Promise<number[]> {
	const statuses: number[] = [];
	while (shouldGoOn()) {
		try {
			statuses.push(await putTransaction(httpUrl, randomUUID(), [], token));
		} catch {
			statuses.push(0);
		}
	}
	return statuses;
}
