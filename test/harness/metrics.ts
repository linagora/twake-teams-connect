import type { PersonLanguageOutcome } from '../../src/modules/language/notice-languages.js';

// How many notifications the bridge counted with this outcome.
export async function fetchNotificationCount(metricsUrl: string, outcome: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_notifications_total', { outcome })) ?? 0;
}

// How many changes a catch-up read the bridge counted with this outcome, once handled, the recent
// chats a new link's read stores included.
export async function fetchCaughtUpCount(metricsUrl: string, outcome: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_caught_up_total', { outcome })) ?? 0;
}

// How many messages the bridge counted in this direction with this outcome.
export async function fetchMessageCount(
	metricsUrl: string,
	direction: string,
	outcome: string
): Promise<number> {
	const labels = { direction, outcome };
	return (await fetchMetric(metricsUrl, 'teams_connect_messages_total', labels)) ?? 0;
}

// How many messages the bridge measured the crossing of in this direction, and the seconds they took
// together.
export async function fetchCrossings(
	metricsUrl: string,
	direction: string
): Promise<{ count: number; seconds: number }> {
	const name = 'teams_connect_message_crossing_seconds';
	return {
		count: (await fetchMetric(metricsUrl, `${name}_count`, { direction })) ?? 0,
		seconds: (await fetchMetric(metricsUrl, `${name}_sum`, { direction })) ?? 0
	};
}

// How many links the bridge counts in this state and of this kind.
export async function fetchLinkCount(
	metricsUrl: string,
	state: string,
	kind: string
): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_links', { state, kind })) ?? 0;
}

// How many requests for a homeserver the notification service counted with this outcome.
export async function fetchHomeserverLookupCount(
	metricsUrl: string,
	outcome: string
): Promise<number> {
	const name = 'teams_connect_homeserver_lookups_total';
	return (await fetchMetric(metricsUrl, name, { outcome })) ?? 0;
}

// How many pairings the notification service counted as ended for this cause.
export async function fetchEndedPairingCount(metricsUrl: string, cause: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_pairings_ended_total', { cause })) ?? 0;
}

// How many pairings the notification service counted with this outcome.
export async function fetchPairingCount(metricsUrl: string, outcome: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_pairings_total', { outcome })) ?? 0;
}

// How many pushes the notification service counted with this outcome.
export async function fetchPushCount(metricsUrl: string, outcome: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_pushes_total', { outcome })) ?? 0;
}

// How many activity notifications the notification service counted with this outcome.
export async function fetchActivityNotificationCount(
	metricsUrl: string,
	outcome: string
): Promise<number> {
	const name = 'teams_connect_activity_notifications_total';
	return (await fetchMetric(metricsUrl, name, { outcome })) ?? 0;
}

// How many times the Twake Chat server answered a person's language with this outcome: a language
// of the seven, none, or no answer at all.
export async function fetchPersonLanguageCount(
	metricsUrl: string,
	outcome: PersonLanguageOutcome
): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_person_languages_total', { outcome })) ?? 0;
}

// How many calls of this operation to Microsoft a service made again after a failure that may pass.
export async function fetchTeamsRetryCount(metricsUrl: string, operation: string): Promise<number> {
	return (await fetchMetric(metricsUrl, 'teams_connect_teams_retries_total', { operation })) ?? 0;
}

// How many calls of this operation Microsoft throttled, answering 429.
export async function fetchTeamsRateLimitedCount(
	metricsUrl: string,
	operation: string
): Promise<number> {
	const name = 'teams_connect_teams_rate_limited_total';
	return (await fetchMetric(metricsUrl, name, { operation })) ?? 0;
}

// The value of a Prometheus sample from the bridge's metrics, with these labels among its own, or
// null when the bridge has no such sample yet.
export async function fetchMetric(
	metricsUrl: string,
	name: string,
	labels: Readonly<Record<string, string>> = {}
): Promise<number | null> {
	const text = await (await fetch(`${metricsUrl}/metrics`)).text();
	const wanted = Object.entries(labels).map(([label, value]) => `${label}="${value}"`);
	for (const line of text.split('\n')) {
		const match = /^([a-z_]+)(?:\{(.*)\})? (\S+)$/.exec(line);
		if (match?.[1] !== name) continue;
		const own = (match[2] ?? '').split(',');
		if (wanted.every((label) => own.includes(label))) return Number(match[3]);
	}
	return null;
}
