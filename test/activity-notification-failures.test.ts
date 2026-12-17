import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { makeMessagePush, makeNewMessage } from './harness/activity-notifications.js';
import { fetchActivityNotificationCount } from './harness/metrics.js';
import {
	listLogLines,
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService
} from './harness/notification-service.js';
import { PAIRING_ID, pairSession, registerColleague } from './harness/pairing.js';
import { postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import { waitUntil } from './harness/wait.js';

// Longer than a poll of the send worker, for an activity notification that would go again to show.
const SETTLING_MS = 3_000;

// What the service does when Microsoft refuses or fails an activity notification, and when a
// pairing leads nowhere (#196): the simulator plays Graph's answers, and Matrix clients the Teams
// colleague's sessions and the internal users who write to them.
describe('activity notification failures', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const startService = async (overrides: ServiceEnv = {}): Promise<RunningNotificationService> =>
		startReadyService(services(), homeserver(), overrides);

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
});
