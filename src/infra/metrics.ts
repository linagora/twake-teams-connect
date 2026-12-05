import { fastify, type FastifyInstance } from 'fastify';
import { collectDefaultMetrics, Counter, Gauge, Registry } from 'prom-client';

export interface Metrics {
	readonly registry: Registry;
	readonly homeserverTransactions: Counter<'outcome'>;
	readonly homeserverActions: Counter<'kind' | 'outcome'>;
	readonly homeserverOutboxPending: Gauge;
}

export function makeMetrics(): Metrics {
	const registry = new Registry();
	collectDefaultMetrics({ register: registry });
	return {
		registry,
		homeserverTransactions: new Counter({
			name: 'teams_connect_homeserver_transactions_total',
			help: 'Homeserver transactions received, by outcome (applied, duplicate, failed)',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		homeserverActions: new Counter({
			name: 'teams_connect_homeserver_actions_total',
			help: 'Calls to the homeserver from the outbox, by kind and outcome (done, failed, retried)',
			labelNames: ['kind', 'outcome'],
			registers: [registry]
		}),
		homeserverOutboxPending: new Gauge({
			name: 'teams_connect_homeserver_outbox_pending',
			help: 'Calls to the homeserver waiting in the outbox',
			registers: [registry]
		})
	};
}

// Metrics go out on their own port, apart from the probes and the inbound traffic.
export function makeMetricsServer(registry: Registry): FastifyInstance {
	const app = fastify({ logger: false });
	app.get('/metrics', async (_request, reply) =>
		reply.header('content-type', registry.contentType).send(await registry.metrics())
	);
	return app;
}
