import { Counter, type Registry } from 'prom-client';

import { makeRegistry } from '../infra/metrics.js';

export interface NotificationServiceMetrics {
	readonly registry: Registry;
	readonly pairingOutcomes: Counter<'outcome'>;
}

export function makeNotificationServiceMetrics(): NotificationServiceMetrics {
	const registry = makeRegistry();
	return {
		registry,
		pairingOutcomes: new Counter({
			name: 'teams_connect_pairings_total',
			help: "Requests to pair, by outcome: made; teams_token_refused or openid_token_refused, a token the service refused; bad_request, from another origin or not a request to pair; or failed, when Microsoft's keys, the homeserver or the database did not answer",
			labelNames: ['outcome'],
			registers: [registry]
		})
	};
}
