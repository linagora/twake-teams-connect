import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import {
	fetchBridgeMetrics,
	MOST_BRIDGE_METRICS_BYTES,
	renderPlatformMetrics
} from '../src/platform/bridges/metrics.js';
import type { BridgeProcess, BridgeProcesses } from '../src/platform/bridges/processes.js';
import { makePlatformMetrics } from '../src/platform/metrics.js';

// What the platform lets of a bridge's metrics into its own. A bridge runs as a child of the platform
// and may be one that misbehaves, so what it writes for Prometheus must not break what the platform
// gives with it, nor what the other bridges give. No Docker: a small server plays each bridge.

const FIRST = 'aaaaaaaaaaaa';
const SECOND = 'bbbbbbbbbbbb';
const CHECK_METRIC = 'teams_connect_platform_bridge_check_passing';
const MIB = 1024 * 1024;

type MetricsAnswer = (response: ServerResponse) => void;

describe('the metrics that the platform reads from a bridge, and gives with its own', () => {
	const servers: Server[] = [];

	afterEach(async () => {
		await Promise.all(
			servers.splice(0).map(
				(server) =>
					new Promise<void>((resolve) => {
						server.closeAllConnections();
						server.close(() => resolve());
					})
			)
		);
	});

	// A bridge whose metrics are this text, or whatever its handler answers.
	const startBridge = async (metrics: string | MetricsAnswer): Promise<BridgeProcess> => {
		const server = createServer((request, response) => {
			if (request.url !== '/metrics') {
				response.writeHead(200).end('{}');
			} else if (typeof metrics === 'string') {
				response.writeHead(200, { 'content-type': 'text/plain; version=0.0.4' }).end(metrics);
			} else {
				metrics(response);
			}
		});
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		servers.push(server);
		const port = (server.address() as AddressInfo).port;
		return {
			ports: { http: port, metrics: port, simulator: port },
			isRunning: () => true,
			waitUntilReady: async () => 'ready',
			stop: async () => undefined
		};
	};

	// The lines that the platform gives at its metrics when these bridges run.
	const render = async (bridges: Readonly<Record<string, BridgeProcess>>): Promise<string[]> => {
		const processes: BridgeProcesses = {
			start: async () => {
				throw new Error('No bridge starts');
			},
			find: (bridgeId) => bridges[bridgeId] ?? null,
			list: () => new Map(Object.entries(bridges)),
			getStatus: () => ({ running: true, exitsInRow: 0, failing: false }),
			stopAll: async () => undefined
		};
		const text = await renderPlatformMetrics(
			makePlatformMetrics(),
			processes,
			Object.keys(bridges)
		);
		return text.split('\n');
	};

	it('labels each sample of a bridge with its id as its one label bridge, whatever the bridge wrote of that label', async () => {
		const bridge = await startBridge(
			[
				'# HELP teams_connect_links Links by state and kind',
				'# TYPE teams_connect_links gauge',
				'teams_connect_links{state="active",bridge="elsewhere",kind="guest"} 3',
				'teams_connect_links{bridge="elsewhere"} 1',
				'teams_connect_links 2',
				'teams_connect_links{state="a,b} \\"quoted\\" }",bridge="x",} 4',
				''
			].join('\n')
		);

		const lines = await render({ [FIRST]: bridge });

		expect(lines.filter((line) => line.startsWith('teams_connect_links'))).toEqual([
			`teams_connect_links{bridge="${FIRST}",state="active",kind="guest"} 3`,
			`teams_connect_links{bridge="${FIRST}"} 1`,
			`teams_connect_links{bridge="${FIRST}"} 2`,
			`teams_connect_links{bridge="${FIRST}",state="a,b} \\"quoted\\" }"} 4`
		]);
	});

	it('leaves out what it cannot read as a sample, or that a metrics page would refuse', async () => {
		const bridge = await startBridge(
			[
				'# HELP teams_connect_links Links by state and kind',
				'# TYPE teams_connect_links gauge',
				'teams_connect_links{state="x",state="y"} 1',
				'teams_connect_links{state="unterminated} 1',
				'teams_connect_links{state="x"} notanumber',
				'teams_connect_links{state="x"}',
				'teams_connect_links_elsewhere{state="x"} 1',
				'something that is no sample',
				'# a comment of the bridge, which is none of the platform',
				'teams_connect_links{state="ok"} 5 1700000000000',
				''
			].join('\n')
		);

		const lines = await render({ [FIRST]: bridge });

		expect(lines.filter((line) => /teams_connect_links|something|# a comment/.test(line))).toEqual([
			'# HELP teams_connect_links Links by state and kind',
			'# TYPE teams_connect_links gauge',
			`teams_connect_links{bridge="${FIRST}",state="ok"} 5 1700000000000`
		]);
	});

	it("describes each metric once, as the first to describe it does, the platform's own first", async () => {
		const first = await startBridge(
			'# HELP teams_connect_links The first help\n# TYPE teams_connect_links gauge\nteams_connect_links 1\n'
		);
		const second = await startBridge(
			'# HELP teams_connect_links Another help\n# TYPE teams_connect_links counter\nteams_connect_links 2\n' +
				"# HELP process_cpu_user_seconds_total Not the platform's help\n# TYPE process_cpu_user_seconds_total gauge\nprocess_cpu_user_seconds_total 0\n"
		);

		const lines = await render({ [FIRST]: first, [SECOND]: second });

		expect(lines.filter((line) => /^# (HELP|TYPE) teams_connect_links /.test(line))).toEqual([
			'# HELP teams_connect_links The first help',
			'# TYPE teams_connect_links gauge'
		]);
		expect(lines.filter((line) => /^teams_connect_links\{/.test(line))).toEqual([
			`teams_connect_links{bridge="${FIRST}"} 1`,
			`teams_connect_links{bridge="${SECOND}"} 2`
		]);
		expect(
			lines.filter((line) => line.startsWith('# TYPE process_cpu_user_seconds_total'))
		).toEqual(['# TYPE process_cpu_user_seconds_total counter']);
	});

	it("keeps the metrics under the platform's own name to the platform", async () => {
		const bridge = await startBridge(
			`# HELP ${CHECK_METRIC} Not the platform's\n# TYPE ${CHECK_METRIC} counter\n${CHECK_METRIC}{check="ready"} 1\n`
		);

		const lines = await render({ [FIRST]: bridge });

		expect(lines.filter((line) => line.startsWith(`# TYPE ${CHECK_METRIC}`))).toEqual([
			`# TYPE ${CHECK_METRIC} gauge`
		]);
		// The platform's own three checks of the bridge, and no more.
		expect(lines.filter((line) => line.startsWith(`${CHECK_METRIC}{`))).toHaveLength(3);
	});

	describe('past the most of them that it reads', () => {
		const fill = (bytes: number): string => {
			const header = '# HELP teams_connect_links Links\n# TYPE teams_connect_links gauge\n';
			const sample = 'teams_connect_links{state="x"} 1\n';
			return header + sample.repeat(Math.ceil((bytes - header.length) / sample.length));
		};

		it('gives none of them, and leaves the metrics of the other bridges as they are', async () => {
			const heavy = await startBridge(fill(MOST_BRIDGE_METRICS_BYTES + 1_024));
			const light = await startBridge(fill(2_048));

			expect(await fetchBridgeMetrics(heavy, 5_000)).toBeNull();
			expect(await fetchBridgeMetrics(light, 5_000)).toContain('teams_connect_links');
			const lines = await render({ [FIRST]: heavy, [SECOND]: light });

			const lightSamples = fill(2_048)
				.split('\n')
				.filter((line) => line.startsWith('teams_connect_links{'));
			expect(lines.filter((line) => line.startsWith('teams_connect_links{'))).toHaveLength(
				lightSamples.length
			);
			expect(lines.filter((line) => line.includes(`bridge="${FIRST}",state=`))).toEqual([]);
			expect(lines).toContain(`${CHECK_METRIC}{bridge="${FIRST}",check="metrics"} 0`);
			expect(lines).toContain(`${CHECK_METRIC}{bridge="${SECOND}",check="metrics"} 1`);
		});

		it('stops reading at the cap, of an answer with no length that goes on far past it', async () => {
			const chunk = 'x'.repeat(64 * 1024);
			const wouldWrite = 64 * MIB;
			let written = 0;
			let closed = false;
			const streaming = await startBridge((response) => {
				response.writeHead(200, { 'content-type': 'text/plain' });
				response.on('close', () => {
					closed = true;
				});
				const writeUntilFull = (): void => {
					while (!closed && written < wouldWrite) {
						written += chunk.length;
						if (!response.write(chunk)) {
							response.once('drain', writeUntilFull);
							return;
						}
					}
					if (!closed) response.end();
				};
				writeUntilFull();
			});

			const metrics = await fetchBridgeMetrics(streaming, 20_000);

			expect(metrics).toBeNull();
			// What a socket holds beyond what the reader took stays well under what the bridge would write.
			expect(written).toBeLessThan(wouldWrite / 2);
		});
	});
});
