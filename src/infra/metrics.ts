import { fastify, type FastifyInstance } from 'fastify';
import { collectDefaultMetrics, Counter, Gauge, Registry } from 'prom-client';

import { reportError } from './errors.js';
import type { Logger } from './logger.js';

export interface ReadGaugeOptions {
	readonly name: string;
	readonly help: string;
	readonly read: () => Promise<number>;
	readonly logger: Logger;
}

export interface Metrics {
	readonly registry: Registry;
	readonly homeserverTransactions: Counter<'outcome'>;
	readonly homeserverActions: Counter<'kind' | 'outcome'>;
	readonly homeserverOutboxPending: Gauge;
	readonly subscriptions: Gauge<'state'>;
	readonly subscriptionCalls: Counter<'operation' | 'result'>;
	readonly lifecycleEvents: Counter<'event' | 'result'>;
	readonly notifications: Counter<'outcome'>;
	readonly inboxPending: Gauge;
	readonly messages: Counter<'direction' | 'outcome'>;
	readonly teamsRateLimited: Counter<'operation'>;
	readonly teamsRetries: Counter<'operation'>;
	readonly fileUrlOpenings: Counter<'outcome'>;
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
		}),
		subscriptions: new Gauge({
			name: 'teams_connect_subscriptions',
			help: 'Subscriptions of the links, by state (pending, active, unsupported)',
			labelNames: ['state'],
			registers: [registry]
		}),
		subscriptionCalls: new Counter({
			name: 'teams_connect_subscription_calls_total',
			help: 'Calls to Microsoft about subscriptions, renewals included, by operation (create, renew, delete) and result (done, not_found, refused, unsupported, rate_limited, transient, failed)',
			labelNames: ['operation', 'result'],
			registers: [registry]
		}),
		lifecycleEvents: new Counter({
			name: 'teams_connect_lifecycle_events_total',
			help: 'Lifecycle events of the subscriptions, by event and result (applied, ignored, rejected)',
			labelNames: ['event', 'result'],
			registers: [registry]
		}),
		notifications: new Counter({
			name: 'teams_connect_notifications_total',
			help: 'Change notifications, by outcome: rejected on receipt; relayed, reactions, duplicate, own_send, system_event, not_bridged, unsupported, not_found, link_ended or failed once the inbox worker handled them',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		inboxPending: new Gauge({
			name: 'teams_connect_inbox_pending',
			help: 'Notifications and lifecycle events waiting in the inbox',
			registers: [registry]
		}),
		messages: new Counter({
			name: 'teams_connect_messages_total',
			help: 'Messages, by direction (teams_to_matrix, matrix_to_teams) and outcome: relayed to Matrix or sent to Teams, failed, unsupported, or unknown, a send that may have reached Teams. From Teams, the notifications of new messages',
			labelNames: ['direction', 'outcome'],
			registers: [registry]
		}),
		teamsRateLimited: new Counter({
			name: 'teams_connect_teams_rate_limited_total',
			help: 'Calls Teams throttled, answering 429, by operation of the TeamsAdapter',
			labelNames: ['operation'],
			registers: [registry]
		}),
		teamsRetries: new Counter({
			name: 'teams_connect_teams_retries_total',
			help: 'Calls to Teams tried again after a failure that may pass, by operation of the TeamsAdapter',
			labelNames: ['operation'],
			registers: [registry]
		}),
		fileUrlOpenings: new Counter({
			name: 'teams_connect_file_url_openings_total',
			help: 'Openings of file URLs, and of any other address under /files, by outcome: served, not_found (unknown, expired, deleted or purged, or any while file URLs are off) or unavailable (the homeserver or the bridge failed)',
			labelNames: ['outcome'],
			registers: [registry]
		})
	};
}

// A gauge read at each scrape: it goes on counting while the worker that empties its queue is
// stuck, and every replica shows the same value. A read that fails keeps the last value.
export function registerReadGauge(registry: Registry, options: ReadGaugeOptions): Gauge {
	const gauge: Gauge = new Gauge({
		name: options.name,
		help: options.help,
		registers: [registry],
		collect: async () => {
			try {
				gauge.set(await options.read());
			} catch (error: unknown) {
				reportError(options.logger, error, {}, `${options.name} read failed`);
			}
		}
	});
	return gauge;
}

// Metrics go out on their own port, apart from the probes and the inbound traffic.
export function makeMetricsServer(registry: Registry): FastifyInstance {
	const app = fastify({ logger: false });
	app.get('/metrics', async (_request, reply) =>
		reply.header('content-type', registry.contentType).send(await registry.metrics())
	);
	return app;
}
