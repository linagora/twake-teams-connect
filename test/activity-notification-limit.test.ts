import { describe, expect, it } from 'vitest';

import {
	makeEventPush,
	makeNewMessage,
	type NewMessage
} from './harness/activity-notifications.js';
import type { LogGuard } from './harness/log-guard.js';
import { fetchActivityNotificationCount } from './harness/metrics.js';
import {
	startReadyService,
	useHomeserver,
	useNotificationServices,
	type RunningNotificationService
} from './harness/notification-service.js';
import { postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import {
	listAttemptsFor,
	measureWait,
	pairInNewTenant,
	pairInTenant,
	pushMessage,
	startRegistryService,
	type PairedColleague,
	type RegistryService
} from './harness/tenant-registry.js';
import { waitUntil, type WaitOptions } from './harness/wait.js';

// "Apps mustn't send more than 10 notifications per minute to a user" (Microsoft Teams Store
// validation guidelines, updated 2026-10-23, read 2026-12-26).
const MOST_IN_A_MINUTE = 10;
const MINUTE_MS = 60_000;
// How soon an activity notification leaves once nothing holds it, or once its turn comes.
const PROMPT_MS = 5_000;
// Long enough for the turn of what waits, a minute after the first of the ten.
const TURN_WAIT_MS = 75_000;
const LONG_TEST_MS = 150_000;
// Long enough for ten to leave at the home tenant's pace, and short enough for a test to see the
// next one dropped.
const MAX_AGE_SECONDS = 8;

// How many activity notifications a Teams colleague gets (#498): the simulator plays Microsoft, and
// stamps each call it gets.
describe('the activity notifications a Teams colleague gets in a minute', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const getLogGuard = (): LogGuard => services().logGuard;
	const makeMessage = (): NewMessage => makeNewMessage(getLogGuard());
	// Another message of the same chat.
	const makeMessageIn = ({ roomId }: NewMessage): NewMessage => ({ ...makeMessage(), roomId });
	const startService = (overrides: ServiceEnv = {}): Promise<RegistryService> =>
		startRegistryService(services(), homeserver(), overrides);
	const pairColleague = (running: RegistryService): Promise<PairedColleague> =>
		pairInNewTenant(running, homeserver(), getLogGuard());

	const waitForOutcomes = async (
		{ metricsUrl }: RunningNotificationService,
		outcome: string,
		count: number,
		options: WaitOptions = {}
	): Promise<void> => {
		await waitUntil(
			async () => (await fetchActivityNotificationCount(metricsUrl, outcome)) === count,
			`${count} activity notifications to end as ${outcome}`,
			options
		);
	};

	it(
		'are ten at most, through a restart of the service: the latest one of each chat that waited leaves once a minute has passed, and nobody else waits',
		async () => {
			const running = await startService();
			const { service, settings } = running;
			const busy = await pairColleague(running);
			const neighbour = await pairInTenant(running, homeserver(), getLogGuard(), busy.tenantId);
			const elsewhere = await pairColleague(running);

			// Each new message of a chat gives one, and each invitation, while they are ten at most.
			const chat = makeMessage();
			for (let index = 1; index < MOST_IN_A_MINUTE; index += 1) {
				await pushMessage(running, busy, makeMessageIn(chat));
			}
			const invitation = makeEventPush(
				busy.pushkey,
				makeMessage(),
				'm.room.member',
				{ membership: 'invite' },
				{ membership: 'invite', user_is_target: true }
			);
			expect((await postPush(service, invitation)).status).toBe(200);
			await waitForOutcomes(service, 'sent', MOST_IN_A_MINUTE);

			const latest = makeMessageIn(chat);
			const quiet = makeMessage();
			for (const message of [makeMessageIn(chat), makeMessageIn(chat), latest, quiet]) {
				await pushMessage(running, busy, message);
			}
			await waitForOutcomes(service, 'superseded', 2);
			expect(await measureWait(running, neighbour, makeMessage())).toBeLessThan(PROMPT_MS);
			expect(await measureWait(running, elsewhere, makeMessage())).toBeLessThan(PROMPT_MS);

			const firstTimes = (await listAttemptsFor(running, busy)).map(({ at }) => at);
			expect(firstTimes).toHaveLength(MOST_IN_A_MINUTE);
			expect(await service.process.stop()).toBe(0);
			const restarted = await startReadyService(services(), homeserver(), settings);
			await waitForOutcomes(restarted, 'sent', 2, { timeoutMs: TURN_WAIT_MS });

			// The turns of two chats may come at the same moment, in one order or the other.
			const received = await restarted.simulator.listActivityNotifications();
			expect(received).toHaveLength(2);
			expect(received.map(({ request }) => request.templateParameters[0]?.value)).toEqual(
				expect.arrayContaining([
					expect.stringContaining(latest.senderName),
					expect.stringContaining(quiet.senderName)
				])
			);
			const laterTimes = (await listAttemptsFor({ service: restarted }, busy)).map(({ at }) => at);
			const waits = laterTimes.map((at, index) => at - (firstTimes[index] ?? at));
			expect(waits).toHaveLength(2);
			expect(waits.filter((wait) => wait < MINUTE_MS)).toEqual([]);
			expect(waits.filter((wait) => wait > MINUTE_MS + PROMPT_MS)).toEqual([]);
		},
		LONG_TEST_MS
	);

	it('are dropped once their bound after the push passes while they wait for their turn', async () => {
		const running = await startService({
			ACTIVITY_NOTIFICATION_MAX_AGE_SECONDS: String(MAX_AGE_SECONDS)
		});
		const colleague = await pairColleague(running);
		for (let index = 0; index < MOST_IN_A_MINUTE; index += 1) {
			await pushMessage(running, colleague, makeMessage());
		}
		await waitForOutcomes(running.service, 'sent', MOST_IN_A_MINUTE);

		await pushMessage(running, colleague, makeMessage());

		await waitForOutcomes(running.service, 'dropped', 1);
		expect(await listAttemptsFor(running, colleague)).toHaveLength(MOST_IN_A_MINUTE);
	});

	it('count one that Microsoft may have taken without an answer, which goes again without waiting for another turn', async () => {
		const running = await startService();
		const { service } = running;
		const colleague = await pairColleague(running);
		for (let index = 1; index < MOST_IN_A_MINUTE; index += 1) {
			await pushMessage(running, colleague, makeMessage());
		}
		await waitForOutcomes(service, 'sent', MOST_IN_A_MINUTE - 1);
		await service.simulator.scriptFaults([{ kind: 'unanswered' }]);
		await pushMessage(running, colleague, makeMessage());
		await waitUntil(
			async () => (await listAttemptsFor(running, colleague)).length === MOST_IN_A_MINUTE,
			'the tenth activity notification to be called for'
		);

		const chat = makeMessage();
		await pushMessage(running, colleague, chat);
		await pushMessage(running, colleague, makeMessageIn(chat));

		await waitForOutcomes(service, 'superseded', 1);
		await waitForOutcomes(service, 'sent', MOST_IN_A_MINUTE);
		expect(await listAttemptsFor(running, colleague)).toHaveLength(MOST_IN_A_MINUTE + 1);
	});
});
