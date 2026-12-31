import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import {
	makeMessagePush,
	makeNewMessage,
	type NewMessage
} from './harness/activity-notifications.js';
import {
	callClientRoute,
	FORBIDDEN,
	makeStatusAlone,
	type ClientRequest
} from './harness/client-routes.js';
import type { LogGuard } from './harness/log-guard.js';
import { fetchEndedPairingCount, fetchPushCount } from './harness/metrics.js';
import {
	listLogLines,
	useHomeserver,
	useNotificationServices
} from './harness/notification-service.js';
import { endPairing, PAIRING_ID, PAIRING_PATH, pairSession } from './harness/pairing.js';
import {
	agePairings,
	dumpDatabase,
	endPairingsDuring,
	holdPushDuring
} from './harness/postgres.js';
import { ACCEPTED, makePush, makeRejection, postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import {
	pairInNewTenant,
	startRegistryService,
	type PairedColleague,
	type RegistryService
} from './harness/tenant-registry.js';
import { waitUntil } from './harness/wait.js';

// The tab reads the same answer whether the pushkey had a pairing or not.
const ENDED = makeStatusAlone(204);
// Longer than the wait between two calls to Microsoft in a home tenant, for one that was under way
// to end.
const CALL_UNDER_WAY_MS = 1_000;

// The pairings the service keeps of one Teams user.
const PAIRINGS_KEPT = 50;

// The bodies that name no pushkey: of other fields, of none, not JSON, longer than any pushkey, or
// of another type.
const UNREADABLE_REQUESTS: readonly ClientRequest[] = [
	{ method: 'DELETE', body: '{"pushkey":42}' },
	{ method: 'DELETE', body: '{"teams_token":"a","openid_token":"b"}' },
	{ method: 'DELETE', body: '' },
	{ method: 'DELETE', body: 'not json' },
	{ method: 'DELETE', body: JSON.stringify({ pushkey: 'a'.repeat(17 * 1_024) }) },
	{ method: 'DELETE', body: 'pushkey=a', contentType: 'application/x-www-form-urlencoded' }
];

// The end of a pairing (#500): the tests play the tab as its Teams colleague signs out, and the
// homeserver that pushes; the simulator receives the activity notifications.
describe('the end of a pairing', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();
	const getLogGuard = (): LogGuard => services().logGuard;

	const startService = (overrides: ServiceEnv = {}): Promise<RegistryService> =>
		startRegistryService(services(), homeserver(), overrides);
	const pairColleague = (running: RegistryService): Promise<PairedColleague> =>
		pairInNewTenant(running, homeserver(), getLogGuard());
	const makeMessage = (): NewMessage => makeNewMessage(getLogGuard());

	it("erases at sign-out the session's pairing and its activity notifications that wait, and leaves the Teams colleague's other session its own", async () => {
		const running = await startService();
		const { service, databaseUrl } = running;
		const { session, teamsUserId, tenantId, pushkey } = await pairColleague(running);
		const otherPushkey = await pairSession(
			service,
			await session.logInAgain(),
			teamsUserId,
			getLogGuard(),
			{ tenantId }
		);
		const erased = makeMessage();
		const kept = makeMessage();
		// Microsoft not answering keeps them waiting.
		await service.simulator.setHealthy(false);
		expect(await postPush(service, makeMessagePush(pushkey, erased))).toEqual(ACCEPTED);
		expect(await postPush(service, makeMessagePush(otherPushkey, kept))).toEqual(ACCEPTED);

		expect(await endPairing(service, pushkey)).toEqual(ENDED);

		const dump = await dumpDatabase(databaseUrl);
		expect([erased, kept].map(({ eventId }) => dump.includes(eventId))).toEqual([false, true]);
		// The homeserver then drops the pusher.
		expect(await postPush(service, makeMessagePush(pushkey, makeMessage()))).toEqual(
			makeRejection(pushkey)
		);
		await sleep(CALL_UNDER_WAY_MS);
		await service.simulator.setHealthy(true);
		await waitUntil(
			async () => (await service.simulator.listActivityNotifications()).length > 0,
			"the other session's activity notification to be sent"
		);
		const received = await service.simulator.listActivityNotifications();
		expect(received.map(({ request }) => request.previewText.content)).toEqual([
			expect.stringContaining(kept.senderName)
		]);
		expect(await fetchEndedPairingCount(service.metricsUrl, 'signed_out')).toBe(1);
		expect(listLogLines(service, 'pairing ended')).toEqual([
			expect.objectContaining({
				pairingId: expect.stringMatching(PAIRING_ID),
				tenantId,
				cause: 'signed_out'
			})
		]);
	});

	it('answers the same for a pushkey that has no pairing, one ended before included, and changes nothing', async () => {
		const running = await startService();
		const { service } = running;
		const { pushkey } = await pairColleague(running);
		const ended = await pairColleague(running);
		await endPairing(service, ended.pushkey);

		expect(await endPairing(service, ended.pushkey)).toEqual(ENDED);
		expect(await endPairing(service, getLogGuard().makeCanary())).toEqual(ENDED);

		expect(await postPush(service, makeMessagePush(pushkey, makeMessage()))).toEqual(ACCEPTED);
		expect(await fetchEndedPairingCount(service.metricsUrl, 'signed_out')).toBe(1);
		expect(listLogLines(service, 'no pairing to end')).toEqual([
			expect.objectContaining({ requestId: expect.any(String) }),
			expect.objectContaining({ requestId: expect.any(String) })
		]);
	});

	it("ends a pairing for the Twake Chat web client's origin only, and for a body that names its pushkey", async () => {
		const running = await startService();
		const { service } = running;
		const { pushkey } = await pairColleague(running);

		for (const origin of ['https://elsewhere.example', null]) {
			expect(await endPairing(service, pushkey, origin)).toEqual(FORBIDDEN);
		}
		for (const request of UNREADABLE_REQUESTS) {
			expect(await callClientRoute(service, PAIRING_PATH, request)).toEqual(makeStatusAlone(400));
		}

		expect(listLogLines(service, 'pairing end refused')).toHaveLength(
			2 + UNREADABLE_REQUESTS.length
		);
		expect(await postPush(service, makeMessagePush(pushkey, makeMessage()))).toEqual(ACCEPTED);
	});

	it('ends a pairing that no push came for in a year, and keeps one as old whose homeserver pushes, if only a count of unread rooms', async () => {
		// The service looks for them every second then, rather than every minute.
		const running = await startService({ ACTIVITY_NOTIFICATION_RETENTION_SECONDS: '1' });
		const { service, databaseUrl } = running;
		const unused = await pairColleague(running);
		const used = await pairColleague(running);

		await agePairings(databaseUrl, 364);
		const badge = { id: '', type: null, sender: '', counts: { unread: 0 } };
		expect(await postPush(service, makePush(used.pushkey, badge))).toEqual(ACCEPTED);
		await agePairings(databaseUrl, 2);
		await waitUntil(
			async () => (await fetchEndedPairingCount(service.metricsUrl, 'unused')) > 0,
			'the unused pairing to end'
		);

		expect(await postPush(service, makeMessagePush(unused.pushkey, makeMessage()))).toEqual(
			makeRejection(unused.pushkey)
		);
		expect(await postPush(service, makeMessagePush(used.pushkey, makeMessage()))).toEqual(ACCEPTED);
		expect(listLogLines(service, 'pairing ended')).toEqual([
			expect.objectContaining({ tenantId: unused.tenantId, cause: 'unused' })
		]);
	});

	it('ends a pairing that no push came for since the bound that the settings give', async () => {
		const running = await startService({ PAIRING_MAX_IDLE_SECONDS: '2' });
		const { service } = running;
		const { pushkey } = await pairColleague(running);

		await waitUntil(
			async () => (await fetchEndedPairingCount(service.metricsUrl, 'unused')) === 1,
			'the pairing to end'
		);

		expect(await postPush(service, makeMessagePush(pushkey, makeMessage()))).toEqual(
			makeRejection(pushkey)
		);
	});

	it('ends the oldest pairing of a Teams colleague who pairs one session more than the service keeps, and leaves the others and another colleague their own', async () => {
		const running = await startService();
		const { service } = running;
		const { session, teamsUserId, tenantId, pushkey } = await pairColleague(running);
		const colleague = await pairColleague(running);
		const later: string[] = [];
		for (let pairs = 0; pairs < PAIRINGS_KEPT; pairs += 1) {
			later.push(await pairSession(service, session, teamsUserId, getLogGuard(), { tenantId }));
		}

		const answers = [];
		for (const key of [pushkey, later[0] ?? '', colleague.pushkey]) {
			answers.push(await postPush(service, makeMessagePush(key, makeMessage())));
		}

		expect(answers).toEqual([makeRejection(pushkey), ACCEPTED, ACCEPTED]);
		expect(await fetchEndedPairingCount(service.metricsUrl, 'too_many')).toBe(1);
		expect(listLogLines(service, 'pairing ended')).toEqual([
			expect.objectContaining({
				pairingId: expect.stringMatching(PAIRING_ID),
				tenantId,
				cause: 'too_many'
			})
		]);
	}, 60_000);

	it('rejects a push that waits for the end of its pairing, and stores nothing of it', async () => {
		const running = await startService();
		const { service, databaseUrl } = running;
		const { pushkey, teamsUserId } = await pairColleague(running);

		const pushed = await endPairingsDuring(databaseUrl, teamsUserId, () =>
			postPush(service, makeMessagePush(pushkey, makeMessage()))
		);

		expect(pushed).toEqual(makeRejection(pushkey));
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(0);
		expect(await dumpDatabase(databaseUrl)).not.toContain(teamsUserId);
	});

	it('erases what a push under way as the pairing ends stores', async () => {
		const running = await startService();
		const { service, databaseUrl } = running;
		const { pushkey, teamsUserId, tenantId } = await pairColleague(running);
		const message = makeMessage();
		await service.simulator.setHealthy(false);

		const push = { tenantId, teamsUserId, eventId: message.eventId };
		const answers = await holdPushDuring<unknown>(databaseUrl, push, [
			() => postPush(service, makeMessagePush(pushkey, message)),
			() => endPairing(service, pushkey)
		]);

		expect(answers).toEqual([ACCEPTED, ENDED]);
		expect(await fetchPushCount(service.metricsUrl, 'stored')).toBe(1);
		expect(await dumpDatabase(databaseUrl)).not.toContain(teamsUserId);
	});
});
