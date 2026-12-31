import { Counter, type Registry } from 'prom-client';

import { makeRegistry } from '../infra/metrics.js';

export interface NotificationServiceMetrics {
	readonly registry: Registry;
	readonly lookupOutcomes: Counter<'outcome'>;
	readonly pairingOutcomes: Counter<'outcome'>;
	readonly pairingEnds: Counter<'cause'>;
	readonly pushOutcomes: Counter<'outcome'>;
	readonly activityNotificationOutcomes: Counter<'outcome'>;
	readonly teamsRateLimited: Counter<'operation'>;
	readonly teamsRetries: Counter<'operation'>;
}

export function makeNotificationServiceMetrics(): NotificationServiceMetrics {
	const registry = makeRegistry();
	const metrics: NotificationServiceMetrics = {
		registry,
		lookupOutcomes: new Counter({
			name: 'teams_connect_homeserver_lookups_total',
			help: "Requests for the homeserver of a Teams colleague, by outcome: named, to the Twake Chat tab, with a sign-in code; named_by_code, to the window in which they sign in; tenant_not_served, for a home tenant that the tenant registry does not hold; teams_token_refused or code_refused, a token or a sign-in code the service refused; bad_request, from another origin or not a request for a homeserver; or failed, when Microsoft's keys or the database did not answer",
			labelNames: ['outcome'],
			registers: [registry]
		}),
		pairingOutcomes: new Counter({
			name: 'teams_connect_pairings_total',
			help: "Requests to pair, by outcome: made; teams_token_refused or openid_token_refused, a token the service refused; bad_request, from another origin or not a request to pair; or failed, when Microsoft's keys, the homeserver or the database did not answer",
			labelNames: ['outcome'],
			registers: [registry]
		}),
		pairingEnds: new Counter({
			name: 'teams_connect_pairings_ended_total',
			help: 'Pairings ended while the service runs, by cause: signed_out, when the Teams colleague signed out of the Twake Chat tab; unused, when no push came for it since its bound; too_many, when they paired more sessions since than the service keeps; or teams_user_unknown, when Microsoft no longer knows its Teams user',
			labelNames: ['cause'],
			registers: [registry]
		}),
		pushOutcomes: new Counter({
			name: 'teams_connect_pushes_total',
			help: 'Pushes the homeserver made, one per pusher, by outcome: stored, an activity notification to send; duplicate, one stored already; badge, a count of unread rooms; ignored, a push of anything else but a message; rejected_pushkey, a pushkey of no pairing, whose pusher the homeserver then drops; failed, when the database did not answer, and the homeserver pushes it again; or bad_request, once for a body that is no push',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		activityNotificationOutcomes: new Counter({
			name: 'teams_connect_activity_notifications_total',
			help: 'Activity notifications, by outcome: sent; app_not_installed, when Microsoft refused it since the Teams app is not installed for its Teams user; superseded, when a later one for the same chat waited with it, its Teams user having got as many as they may in a minute; dropped, when it was still unsent past its bound after the push; or failed, when Microsoft did not take it for any other reason',
			labelNames: ['outcome'],
			registers: [registry]
		}),
		// The bridge's names and labels, so that one dashboard reads both services.
		teamsRateLimited: new Counter({
			name: 'teams_connect_teams_rate_limited_total',
			help: 'Calls Microsoft throttled, answering 429, by operation of the TeamsAppAdapter',
			labelNames: ['operation'],
			registers: [registry]
		}),
		teamsRetries: new Counter({
			name: 'teams_connect_teams_retries_total',
			help: 'Calls to Microsoft tried again after a failure that may pass, by operation of the TeamsAppAdapter',
			labelNames: ['operation'],
			registers: [registry]
		})
	};
	// The chart's alert watches these grow, and Prometheus sees no growth in a series that appears
	// with its first failure: each starts at zero.
	metrics.activityNotificationOutcomes.inc({ outcome: 'failed' }, 0);
	metrics.activityNotificationOutcomes.inc({ outcome: 'dropped' }, 0);
	return metrics;
}
