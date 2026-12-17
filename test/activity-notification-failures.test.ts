import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import {
	makeMessagePush,
	makeNewMessage,
	openDirectChat,
	type DirectChat
} from './harness/activity-notifications.js';
import { fetchActivityNotificationCount, fetchPushCount } from './harness/metrics.js';
import {
	listLogLines,
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService
} from './harness/notification-service.js';
import { PAIRING_ID, PUSHER_APP_ID, pairSession, registerColleague } from './harness/pairing.js';
import { postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import { waitUntil } from './harness/wait.js';

// Longer than a poll of the send worker, for an activity notification that would go again to show.
const SETTLING_MS = 3_000;
// Long enough for the homeserver to push an event to each of its pushers while Microsoft holds its
// answer back.
const ANSWER_DELAY_MS = 5_000;

// What the service does when Microsoft refuses or fails an activity notification, and when a
// pairing leads nowhere (#196): the simulator plays Graph's answers, and Matrix clients the Teams
// colleague's sessions and the internal users who write to them.
describe('activity notification failures', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> =>
		startReadyService(services(), homeserver(), overrides);

	const openChat = (): Promise<DirectChat> => openDirectChat(homeserver(), services().logGuard);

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
