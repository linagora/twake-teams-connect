import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, inject, it } from 'vitest';

import {
	makeMessagePush,
	makeNewMessage,
	openDirectChat,
	type DirectChat
} from './harness/activity-notifications.js';
import {
	fetchActivityNotificationCount,
	fetchEndedPairingCount,
	fetchPushCount,
	fetchTeamsRateLimitedCount,
	fetchTeamsRetryCount
} from './harness/metrics.js';
import {
	listLogLines,
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService
} from './harness/notification-service.js';
import { PAIRING_ID, PUSHER_APP_ID, pairSession, registerColleague } from './harness/pairing.js';
import { createDatabase } from './harness/postgres.js';
import { postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import { waitUntil } from './harness/wait.js';

// Longer than a poll of the send worker, for an activity notification that would go again to show.
const SETTLING_MS = 3_000;
// Long enough for the homeserver to push an event to each of its pushers while Microsoft holds its
// answer back.
const ANSWER_DELAY_MS = 5_000;
// What may part the clock the simulator stamps attempts by from the one the worker waits by.
const CLOCK_SLACK_MS = 10;
// The operation of the port the metrics name activity notifications after.
const SEND_OPERATION = 'sendActivityNotification';
// Microsoft holding back each answer longer than the bound after the push leaves the third of
// three activity notifications late before it can go.
const SLOW_ANSWER_MS = 6_000;
const SLOW_MAX_AGE_SECONDS = 8;
// Long enough for three slow answers.
const SLOW_WAIT_MS = 40_000;
// Longer than a poll of the send worker, for an activity notification sent too early to show.
const RETRY_AFTER_SECONDS = 2;
// A hold longer than the bound after the push of the activity notifications it holds.
const HELD_RETRY_AFTER_SECONDS = 5;
const HELD_MAX_AGE_SECONDS = 2;
// Longer than a service takes to stop and start again.
const RESTART_RETRY_AFTER_SECONDS = 6;
// What may part the clocks two processes stamp attempts by.
const CROSS_PROCESS_SLACK_MS = 100;
// Four activity notifications a second at most, under Graph's limit for the app in a tenant.
const SEND_SPACING_MS = 250;
// Enough activity notifications at once for a send closer than the spacing to show.
const PACED_COUNT = 6;

// What the service does when Microsoft refuses or fails an activity notification, and when a
// pairing leads nowhere (#196): the simulator plays Graph's answers, and Matrix clients the Teams
// colleague's sessions and the internal users who write to them.
describe('activity notification failures', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> =>
		startReadyService(services(), homeserver(), overrides);

	const openChat = (): Promise<DirectChat> => openDirectChat(homeserver(), services().logGuard);

	// A 5xx says Microsoft failed the request, which may pass later: the worker sends it again, one
	// second after the first failure, then twice as long after each (spec #188).
	it('sends again, with a backoff, an activity notification Microsoft failed, and counts each attempt again', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([{ kind: 'unavailable' }, { kind: 'unavailable' }]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be sent'
		);
		const attempts = await service.simulator.listAttempts();
		expect(attempts.map(({ fault }) => fault)).toEqual(['unavailable', 'unavailable', null]);
		const [first, second, third] = attempts.map(({ at }) => at);
		expect((second ?? 0) - (first ?? 0)).toBeGreaterThanOrEqual(1_000 - CLOCK_SLACK_MS);
		expect((third ?? 0) - (second ?? 0)).toBeGreaterThanOrEqual(2_000 - CLOCK_SLACK_MS);
		expect(await fetchTeamsRetryCount(service.metricsUrl, SEND_OPERATION)).toBe(2);
		expect(await service.simulator.listActivityNotifications()).toHaveLength(1);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'failed')).toBe(0);
	});

	// A pass reads the due activity notifications together, then sends them one after the other: one
	// whose bound after the push passes meanwhile is dropped rather than sent late (spec #188).
	it('drops an activity notification whose bound passes while Microsoft holds back its answers to those before it', async () => {
		const service = await startService({
			ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS: String(SLOW_MAX_AGE_SECONDS)
		});
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.setDelay(SLOW_ANSWER_MS);

		// The first holds the worker while the two others wait, to be read together.
		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'dropped')) === 1,
			'the last activity notification to be dropped',
			{ timeoutMs: SLOW_WAIT_MS }
		);
		expect(await service.simulator.listAttempts()).toHaveLength(2);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'sent')).toBe(2);
	});

	// An answer that does not come may follow an activity notification Microsoft took: sent again, in
	// its chain, it takes the place of the first (#195).
	it("sends again, in its chain, an activity notification whose answer did not come, which leaves the Teams colleague's feed one", async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([{ kind: 'unanswered' }]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be sent'
		);
		const received = await service.simulator.listActivityNotifications();
		expect(received).toHaveLength(2);
		expect(received[1]).toEqual(received[0]);
		expect(await service.simulator.listActivityFeed()).toHaveLength(1);
		expect(await fetchTeamsRetryCount(service.metricsUrl, SEND_OPERATION)).toBe(1);
	});

	// Graph throttles an app past its limits with 429, whose Retry-After says how many seconds to
	// wait (Microsoft Graph throttling guidance, updated 2025-08-06, read 2026-12-17). The limit on
	// activity notifications is the app's in its tenant, so that the worker sends none meanwhile
	// (spec #188).
	it('waits out the Retry-After of a 429 before sending any activity notification, then sends each once', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([
			{ kind: 'rate_limited', retryAfterSeconds: RETRY_AFTER_SECONDS }
		]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 2,
			'both activity notifications to be sent'
		);
		const attempts = await service.simulator.listAttempts();
		expect(attempts.map(({ fault }) => fault)).toEqual(['rate_limited', null, null]);
		const [throttledAt = 0, ...sentAt] = attempts.map(({ at }) => at);
		expect(
			sentAt.map((at) => at - throttledAt >= RETRY_AFTER_SECONDS * 1_000 - CLOCK_SLACK_MS)
		).toEqual([true, true]);
		expect(await fetchTeamsRateLimitedCount(service.metricsUrl, SEND_OPERATION)).toBe(1);
		expect(await fetchTeamsRetryCount(service.metricsUrl, SEND_OPERATION)).toBe(1);
		expect(await service.simulator.listActivityNotifications()).toHaveLength(2);
	});

	// Without a Retry-After, Microsoft asks a throttled app to back off exponentially (Microsoft
	// Graph throttling guidance, updated 2025-08-06, read 2026-12-17).
	it('waits a backoff, doubled at each 429 in a row, when Microsoft names no wait', async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([
			{ kind: 'rate_limited', retryAfterSeconds: null },
			{ kind: 'rate_limited', retryAfterSeconds: null }
		]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification to be sent'
		);
		const attempts = await service.simulator.listAttempts();
		expect(attempts.map(({ fault }) => fault)).toEqual(['rate_limited', 'rate_limited', null]);
		const [first, second, third] = attempts.map(({ at }) => at);
		expect((second ?? 0) - (first ?? 0)).toBeGreaterThanOrEqual(1_000 - CLOCK_SLACK_MS);
		expect((third ?? 0) - (second ?? 0)).toBeGreaterThanOrEqual(2_000 - CLOCK_SLACK_MS);
		expect(await fetchTeamsRateLimitedCount(service.metricsUrl, SEND_OPERATION)).toBe(2);
	});

	// A hold lasts as long as Microsoft asks, which may outlast the bound after the push of the
	// activity notifications it holds: each pass drops them meanwhile (spec #188).
	it('drops the activity notifications a 429 holds past their bound after the push, without sending them', async () => {
		const service = await startService({
			ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS: String(HELD_MAX_AGE_SECONDS)
		});
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([
			{ kind: 'rate_limited', retryAfterSeconds: HELD_RETRY_AFTER_SECONDS }
		]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'dropped')) === 2,
			'both activity notifications to be dropped'
		);
		const attempts = await service.simulator.listAttempts();
		expect(attempts.map(({ fault }) => fault)).toEqual(['rate_limited']);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'sent')).toBe(0);
	});

	// The wait of an activity notification Microsoft throttled is kept with it, so that a service
	// that starts again, with no hold in memory, sends it no earlier (spec #188).
	it('sends no earlier than its Retry-After an activity notification Microsoft throttled, though the service started again meanwhile', async () => {
		const { logGuard } = services();
		// One service, which starts again on its database with its settings.
		const settings = {
			DATABASE_URL: await createDatabase(inject('postgresAdminUrl')),
			HOME_TENANT_ID: randomUUID(),
			TEAMS_APP_CATALOG_ID: randomUUID(),
			MICROSOFT_CLIENT_ID: randomUUID(),
			MICROSOFT_CLIENT_SECRET: logGuard.makeCanary()
		};
		const stopped = await startService(settings);
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(stopped, session, teamsUserId, logGuard);
		await stopped.simulator.scriptFaults([
			{ kind: 'rate_limited', retryAfterSeconds: RESTART_RETRY_AFTER_SECONDS }
		]);
		await postPush(stopped, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		await waitUntil(
			async () => (await fetchTeamsRetryCount(stopped.metricsUrl, SEND_OPERATION)) === 1,
			'the activity notification to wait out its Retry-After'
		);
		const [throttled] = await stopped.simulator.listAttempts();

		const exitCode = await stopped.process.stop();
		const started = await startService(settings);

		expect(exitCode).toBe(0);
		await waitUntil(
			async () => (await fetchActivityNotificationCount(started.metricsUrl, 'sent')) === 1,
			'the activity notification to be sent'
		);
		const [resent] = await started.simulator.listAttempts();
		expect((resent?.at ?? 0) - (throttled?.at ?? 0)).toBeGreaterThanOrEqual(
			RESTART_RETRY_AFTER_SECONDS * 1_000 - CROSS_PROCESS_SLACK_MS
		);
	});

	// Graph serves the app five activity notifications a second in a tenant, whoever the Teams
	// colleague, and throttles one that keeps above about 83 percent of that over a longer window
	// (Microsoft Graph service-specific throttling limits, updated 2026-11-19, read 2026-12-17).
	it('sends at most four activity notifications a second, to Teams colleagues taken together', async () => {
		const service = await startService();
		const { logGuard } = services();
		const first = await registerColleague(homeserver(), logGuard);
		const second = await registerColleague(homeserver(), logGuard);
		const firstPushkey = await pairSession(service, first.session, first.teamsUserId, logGuard);
		const secondPushkey = await pairSession(service, second.session, second.teamsUserId, logGuard);

		for (let index = 0; index < PACED_COUNT; index += 1) {
			const pushkey = index % 2 === 0 ? firstPushkey : secondPushkey;
			await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));
		}

		await waitUntil(
			async () =>
				(await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === PACED_COUNT,
			'every activity notification to be sent'
		);
		const attempts = await service.simulator.listAttempts();
		expect(new Set(attempts.map(({ teamsUserId }) => teamsUserId)).size).toBe(2);
		const times = attempts.map(({ at }) => at);
		const gaps = times.slice(1).map((at, index) => at - (times[index] ?? at));
		expect(gaps).toHaveLength(PACED_COUNT - 1);
		expect(gaps.filter((gap) => gap < SEND_SPACING_MS - CLOCK_SLACK_MS)).toEqual([]);
	});

	// Graph refuses an activity notification with 403 to a Teams user for whom the Teams app is not
	// installed, which only the tenant admin mends (spec #188). Once they install it, the pairing
	// serves again.
	it("counts an activity notification Microsoft refuses since the Teams app is not installed for the Teams colleague, logs it with the pairing's id alone, sends it no more, and keeps the pairing", async () => {
		const service = await startService();
		const { logGuard } = services();
		const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
		const pushkey = await pairSession(service, session, teamsUserId, logGuard);
		await service.simulator.scriptFaults([{ kind: 'forbidden' }]);

		await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		await waitUntil(
			async () =>
				(await fetchActivityNotificationCount(service.metricsUrl, 'app_not_installed')) === 1,
			'the activity notification to be counted as not sent for want of the Teams app'
		);
		await sleep(SETTLING_MS);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);
		expect(await fetchActivityNotificationCount(service.metricsUrl, 'failed')).toBe(0);
		const pairingIds = listLogLines(service, 'pairing made').map((line) => line['pairingId']);
		expect(pairingIds).toEqual([expect.stringMatching(PAIRING_ID)]);
		const lines = listLogLines(service, 'teams app not installed');
		expect(lines).toEqual([expect.objectContaining({ pairingId: pairingIds[0] })]);
		expect(lines[0]).not.toHaveProperty('eventId');
		expect(lines[0]).not.toHaveProperty('roomId');
		expect(lines[0]).not.toHaveProperty('correlationId');

		const answer = await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

		expect(answer).toEqual({ status: 200, body: { rejected: [] } });
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the next activity notification to be sent'
		);
		expect(await service.simulator.listActivityNotifications()).toHaveLength(1);
	});

	// Graph answers 400, "Specified activity with type 'message' could not be found in the app
	// manifest" (Microsoft Q&A, question 543969, 2021-09-08, read 2026-12-26), as where the home tenant
	// still has the package of before the declared types: no later attempt gets another answer. That it
	// refuses a parameter alike is an inference.
	it.each([
		{ undeclared: 'a type', installed: [] },
		{
			undeclared: 'a parameter',
			installed: [{ type: 'newMessage', templateText: '{writer} wrote to you in Twake Chat' }]
		}
	])(
		'counts as failed, logs with ids alone and sends no more an activity notification with $undeclared that the installed Teams app does not declare, and sends the next one once it does',
		async ({ installed }) => {
			const service = await startService();
			const { logGuard } = services();
			const { session, teamsUserId } = await registerColleague(homeserver(), logGuard);
			const pushkey = await pairSession(service, session, teamsUserId, logGuard);
			await service.simulator.setInstalledActivityTypes(installed);
			const refused = makeNewMessage(logGuard);

			await postPush(service, makeMessagePush(pushkey, refused));

			await waitUntil(
				async () => (await fetchActivityNotificationCount(service.metricsUrl, 'failed')) === 1,
				'the activity notification to be counted as failed'
			);
			await sleep(SETTLING_MS);
			const attempts = await service.simulator.listAttempts();
			expect(attempts.map(({ fault }) => fault)).toEqual(['undeclared']);
			expect(await service.simulator.listActivityNotifications()).toEqual([]);
			expect(listLogLines(service, 'activity notification failed')).toEqual([
				expect.objectContaining({
					eventId: refused.eventId,
					roomId: refused.roomId,
					pairingId: expect.stringMatching(PAIRING_ID),
					failure: 'REFUSED'
				})
			]);

			await service.simulator.setInstalledActivityTypes([
				{ type: 'newMessage', templateText: '{sender} wrote to you in Twake Chat' }
			]);
			await postPush(service, makeMessagePush(pushkey, makeNewMessage(logGuard)));

			await waitUntil(
				async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
				'the next activity notification to be sent'
			);
		}
	);

	// Graph answers 404 for a Teams user it no longer knows: the service ends each of their pairings,
	// rejects their pushkeys from then on, and the homeserver drops the pushers it rejects (spec
	// #188, Synapse v1.160.0). Another Teams colleague's pairing serves on.
	it('ends every pairing of a Teams colleague Microsoft no longer knows, and theirs alone; it rejects their pushkeys afterwards, and the homeserver drops their pushers', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const otherSession = await chat.colleague.logInAgain();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		await pairSession(service, otherSession, chat.teamsUserId, logGuard);
		const other = await registerColleague(homeserver(), logGuard);
		const otherPushkey = await pairSession(service, other.session, other.teamsUserId, logGuard);
		await service.simulator.scriptFaults([{ kind: 'not_found' }]);
		// Microsoft answers once the homeserver pushed the text to both pushers.
		await service.simulator.setDelay(ANSWER_DELAY_MS);

		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await waitUntil(
			async () => (await fetchPushCount(service.metricsUrl, 'duplicate')) === 1,
			'the homeserver to push the text to both pushers'
		);
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'failed')) === 1,
			'the activity notification to be counted as failed'
		);
		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());

		await waitUntil(
			async () => (await chat.colleague.fetchPushers()).length === 0,
			'the homeserver to drop the pushers'
		);
		expect(await fetchPushCount(service.metricsUrl, 'rejected_pushkey')).toBe(2);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		// The pairings were made in order: the Teams colleague's two sessions, then the other's.
		const madeIds = listLogLines(service, 'pairing made').map((line) => line['pairingId']);
		const endedIds = listLogLines(service, 'pairing ended').map((line) => line['pairingId']);
		expect(madeIds).toHaveLength(3);
		expect(new Set(endedIds)).toEqual(new Set(madeIds.slice(0, 2)));
		expect(endedIds).toHaveLength(2);
		expect(await fetchEndedPairingCount(service.metricsUrl, 'teams_user_unknown')).toBe(2);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);

		await service.simulator.setDelay(0);
		const answer = await postPush(service, makeMessagePush(otherPushkey, makeNewMessage(logGuard)));

		expect(answer).toEqual({ status: 200, body: { rejected: [] } });
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			"the other Teams colleague's activity notification to be sent"
		);
	});

	// A pusher the service never paired, as one left by a pairing it no longer holds: the homeserver
	// drops a pusher whose pushkey the push gateway rejects (spec #188, Synapse v1.160.0).
	it('rejects the pushkey of a pusher it never paired, and the homeserver drops that pusher', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const pushkey = logGuard.makeCanary();
		await chat.colleague.setHttpPusher(PUSHER_APP_ID, pushkey, service.pushGatewayUrl);
		expect(await chat.colleague.fetchPushers()).toHaveLength(1);

		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());

		await waitUntil(
			async () => (await chat.colleague.fetchPushers()).length === 0,
			'the homeserver to drop the pusher'
		);
		expect(await fetchPushCount(service.metricsUrl, 'rejected_pushkey')).toBe(1);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(0);
		expect(await service.simulator.listActivityNotifications()).toEqual([]);
	});

	// Signing out deletes the session's device, and the homeserver its pushers with it (spec #188,
	// Synapse v1.160.0).
	it('loses the pusher of a session that signs out, and gives its Teams colleague no more activity notifications through it', async () => {
		const service = await startService();
		const { logGuard } = services();
		const chat = await openChat();
		const otherSession = await chat.colleague.logInAgain();
		await pairSession(service, chat.colleague, chat.teamsUserId, logGuard);
		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === 1,
			'the activity notification through the pusher to be sent'
		);
		expect(await otherSession.fetchPushers()).toHaveLength(1);

		await chat.colleague.logOut();

		expect(await otherSession.fetchPushers()).toEqual([]);
		await chat.writer.sendText(chat.roomId, logGuard.makeCanary());
		await sleep(SETTLING_MS);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		expect(await fetchPushCount(service.metricsUrl, 'rejected_pushkey')).toBe(0);
		expect(await service.simulator.listActivityNotifications()).toHaveLength(1);
	});
});
