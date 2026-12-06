import { describe, expect, inject, it } from 'vitest';

import { makeToken } from './harness/bridge-process.js';
import { createDatabase, endConnectionsFor, startPostgres } from './harness/postgres.js';
import { SimulatorControl } from './harness/simulator.js';
import { fetchStatus, isLive, isReady, useStack } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

// Long enough for the database to end connections in the middle of the workers' passes, each
// second.
const ENDING_CONNECTIONS_MS = 10_000;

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

	it('stays up while its database ends its connections again and again, and is ready again afterwards', async () => {
		const postgres = await startPostgres();
		try {
			const databaseUrl = await createDatabase(postgres.adminUrl);
			const bridge = await stack().startExtraBridge({ DATABASE_URL: databaseUrl });
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready');

			await endConnectionsFor(
				postgres.adminUrl,
				databaseUrl,
				ENDING_CONNECTIONS_MS,
				() => bridge.process.exitCode !== null
			);

			expect(bridge.process.exitCode).toBeNull();
			await waitUntil(() => isReady(bridge.httpUrl), 'the bridge to be ready again');
			expect(await bridge.process.stop()).toBe(0);
		} finally {
			await postgres.container.remove();
		}
	});
});
