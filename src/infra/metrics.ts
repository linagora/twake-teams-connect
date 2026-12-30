import type { FastifyInstance } from 'fastify';
import {
	collectDefaultMetrics,
	Counter,
	Gauge,
	Histogram,
	Registry,
	type LabelValues
} from 'prom-client';

import { reportError } from './errors.js';
import { makeServer, type Probes } from './http.js';
import type { Logger } from './logger.js';

export interface GaugeSample<T extends string> {
	readonly labels: LabelValues<T>;
	readonly value: number;
}

export interface ReadGaugeOptions<T extends string> {
	readonly name: string;
	readonly help: string;
	readonly labelNames: readonly T[];
	// A sample the read leaves out keeps its last value.
	readonly read: () => Promise<ReadonlyArray<GaugeSample<T>>>;
	readonly logger: Logger;
}

export interface Metrics {
	readonly registry: Registry;
	readonly homeserverTransactions: Counter<'outcome'>;
	readonly homeserverActions: Counter<'kind' | 'outcome'>;
	readonly homeserverOutboxPending: Gauge;
	readonly personLanguages: Counter<'outcome'>;
	readonly subscriptions: Gauge<'state'>;
	readonly subscriptionCalls: Counter<'operation' | 'result'>;
	readonly lifecycleEvents: Counter<'event' | 'result'>;
	readonly notifications: Counter<'outcome'>;
	readonly inboxPending: Gauge;
	readonly messages: Counter<'direction' | 'outcome'>;
	readonly messageCrossings: Histogram<'direction'>;
	readonly teamsRateLimited: Counter<'operation'>;
	readonly teamsRetries: Counter<'operation'>;
	readonly fileUrlOpenings: Counter<'outcome'>;
	readonly catchUpReads: Counter<'reason' | 'outcome'>;
	readonly catchUpChatsLeftOut: Counter<'failure'>;
	readonly caughtUpChanges: Counter<'outcome'>;
	readonly historyMessages: Counter<'outcome'>;
}

// A service's registry, which starts with Node's and the process's default metrics.
export function makeRegistry(): Registry {
	const registry = new Registry();
	collectDefaultMetrics({ register: registry });
	return registry;
}

export function makeMetrics(): Metrics {
	const registry = makeRegistry();
	const metrics: Metrics = {
		registry,
		homeserverTransactions: new Counter({
			name: 'teams_connect_homeserver_transactions_total',
			help: 'Homeserver transactions received, by outcome (applied, duplicate, failed)',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		homeserverActions: new Counter({
			name: 'teams_connect_homeserver_actions_total',
			help: 'Calls to the homeserver from the outbox, by kind and outcome (done, failed, retried, given_up)',
			labelNames: ['kind', 'outcome'],
			registers: [registry]
		}),
		homeserverOutboxPending: new Gauge({
			name: 'teams_connect_homeserver_outbox_pending',
			help: 'Calls to the homeserver waiting in the outbox',
			registers: [registry]
		}),
		personLanguages: new Counter({
			name: 'teams_connect_person_languages_total',
			help: "The Twake Chat server's answers when asked a person's language, by outcome (language: one of the seven, other: a language of none of the seven, absent: none named, off: the common settings are not on, so that nobody was asked, unanswered)",
			labelNames: ['outcome'],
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
			help: 'Calls to Microsoft about subscriptions, renewals included, by operation (create, renew, delete) and result (done, not_found, refused, unsupported, rate_limited, transient, sign_in_required, credentials_rejected, quota_reached, failed)',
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
			help: 'Change notifications, by outcome: rejected on receipt; relayed, reactions, deleted, edited, members, renamed, duplicate, own_send, system_event, not_bridged, unsupported, not_found, link_ended, refused, encrypted or failed once the inbox worker handled them',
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
			help: 'Messages, by direction (teams_to_matrix, matrix_to_teams) and outcome: relayed to Matrix or sent to Teams, failed, unsupported, unknown, a send that may have reached Teams, or link_broken, a send no link could make while some were broken. From Teams, the notifications of new messages',
			labelNames: ['direction', 'outcome'],
			registers: [registry]
		}),
		messageCrossings: new Histogram({
			name: 'teams_connect_message_crossing_seconds',
			help: 'Seconds a message took to cross, by direction, from its posting to its showing on the other side, the waits of a catch-up or of a retry included. The history a portal room opens with is left out',
			labelNames: ['direction'],
			buckets: [1, 2, 3, 5, 10, 30, 60, 300, 900, 3_600],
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
		}),
		catchUpReads: new Counter({
			name: 'teams_connect_catch_ups_total',
			help: "Catch-up reads of a link's chats, by reason (reconciliation, linking, resubscription or restart) and outcome: read, once what it read reached the inbox, or postponed, when a call failed and the read waits for its next attempt",
			labelNames: ['reason', 'outcome'],
			registers: [registry]
		}),
		catchUpChatsLeftOut: new Counter({
			name: 'teams_connect_catch_up_chats_left_out_total',
			help: 'Chats a catch-up left out of its read, their messages unread, by the failure of the listing of their messages: refused, not_found, unsupported, or transient for a portal room, whose next read goes back to where its last one stopped',
			labelNames: ['failure'],
			registers: [registry]
		}),
		caughtUpChanges: new Counter({
			name: 'teams_connect_caught_up_total',
			help: 'Changes of messages a catch-up read, by outcome once the inbox worker handled them, as for change notifications: relayed counts the messages whose notification never came, or came late',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		historyMessages: new Counter({
			name: 'teams_connect_history_messages_total',
			help: 'Messages of the history a portal room opens with, by outcome, as for change notifications: relayed counts those the room shows',
			labelNames: ['outcome'],
			registers: [registry]
		})
	};
	// The chart's alerts watch these grow, and Prometheus sees no growth in a series that appears with
	// its first failure: each starts at zero.
	metrics.subscriptionCalls.inc({ operation: 'renew', result: 'credentials_rejected' }, 0);
	metrics.messages.inc({ direction: 'teams_to_matrix', outcome: 'failed' }, 0);
	metrics.messages.inc({ direction: 'matrix_to_teams', outcome: 'failed' }, 0);
	return metrics;
}

// A gauge read at each scrape: every replica shows the same value, and one that counts a queue
// goes on counting while the worker that empties it is stuck. A read that fails keeps the last
// values.
export function registerReadGauge<T extends string>(
	registry: Registry,
	options: ReadGaugeOptions<T>
): Gauge<T> {
	const gauge: Gauge<T> = new Gauge({
		name: options.name,
		help: options.help,
		labelNames: options.labelNames,
		registers: [registry],
		collect: async () => {
			try {
				for (const { labels, value } of await options.read()) gauge.set(labels, value);
			} catch (error: unknown) {
				reportError(options.logger, error, {}, `${options.name} read failed`);
			}
		}
	});
	return gauge;
}

// What the service's probes answer, so that an alert can tell a service that is not ready without
// reading Kubernetes' own state.
export function registerProbesGauge(registry: Registry, probes: Probes, logger: Logger): void {
	registerReadGauge(registry, {
		name: 'teams_connect_probe_passing',
		help: "Whether the service's probe passes (1) or not (0), by probe (live, ready), read at each scrape",
		labelNames: ['probe'],
		read: async () => [
			{ labels: { probe: 'live' }, value: probes.isLive() ? 1 : 0 },
			{ labels: { probe: 'ready' }, value: (await probes.checkReadiness()).ready ? 1 : 0 }
		],
		logger
	});
}

// Metrics go out on their own port, apart from the probes and the inbound traffic.
export function makeMetricsServer(registry: Registry): FastifyInstance {
	const app = makeServer();
	registerMetricsRoute(app, registry, () => registry.metrics());
	return app;
}

export function registerMetricsRoute(
	app: FastifyInstance,
	registry: Registry,
	render: () => Promise<string>
): void {
	app.get('/metrics', async (_request, reply) =>
		reply.header('content-type', registry.contentType).send(await render())
	);
}
