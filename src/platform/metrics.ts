import { Counter, Gauge, type Registry } from 'prom-client';

import { makeRegistry } from '../infra/metrics.js';

export interface PlatformMetrics {
	readonly registry: Registry;
	readonly bridgeRestarts: Counter<'bridge'>;
	readonly bridgeChecks: Gauge<'bridge' | 'check'>;
}

export function makePlatformMetrics(): PlatformMetrics {
	const registry = makeRegistry();
	return {
		registry,
		bridgeRestarts: new Counter({
			name: 'teams_connect_platform_bridge_restarts_total',
			help: "Starts of a bridge's process again after it exited, by bridge",
			labelNames: ['bridge'],
			registers: [registry]
		}),
		bridgeChecks: new Gauge({
			name: 'teams_connect_platform_bridge_check_passing',
			help: "Whether each bridge the platform keeps running passes a check at this scrape (1) or not (0), by bridge and check: live and ready, its probes, and metrics, whether this answer holds the bridge's own metrics",
			labelNames: ['bridge', 'check'],
			registers: [registry]
		})
	};
}
