import { Counter, type Registry } from 'prom-client';

import { makeRegistry } from '../infra/metrics.js';

export interface PlatformMetrics {
	readonly registry: Registry;
	readonly bridgeRestarts: Counter<'bridge'>;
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
		})
	};
}
