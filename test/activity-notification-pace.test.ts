import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { makeActivityNotificationPace } from '../src/notification-service/modules/activity-notifications/pace.js';
import { makeMessagePush, makeNewMessage } from './harness/activity-notifications.js';
import type { LogGuard } from './harness/log-guard.js';
import { fetchActivityNotificationCount, fetchTeamsRateLimitedCount } from './harness/metrics.js';
import {
	useHomeserver,
	useNotificationServices,
	type ActivityNotificationAttempt
} from './harness/notification-service.js';
import { postPush } from './harness/push-gateway.js';
import type { ServiceEnv } from './harness/service-process.js';
import { isLive } from './harness/stack.js';
import {
	pairInNewTenant,
	startRegistryService,
	type PairedColleague,
	type RegistryService
} from './harness/tenant-registry.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The operation of the port the metrics name activity notifications after.
const SEND_OPERATION = 'sendActivityNotification';
// Four activity notifications a second at most in a home tenant, and forty across home tenants,
// under Graph's limits for the app: five and fifty.
const TENANT_SPACING_MS = 250;
const APP_SPACING_MS = 25;
// What may part the clock the simulator stamps attempts by from the one the worker waits by.
const CLOCK_SLACK_MS = 10;
// By how much a timer of Node.js may fire early.
const TIMER_SLACK_MS = 2;
// Enough home tenants for the app's pace to hold back calls that each home tenant's lets go.
const CALLING_TENANTS = 14;
const CALLS_IN_EACH = 4;
// How soon an activity notification leaves whatever other home tenants wait for (#497).
const PROMPT_MS = 2_000;
// Enough home tenants, with enough activity notifications each, for calls closer than the pace, or
// made one home tenant after the other, to show.
const PACED_TENANTS = 4;
const PACED_COUNT = 5;
// A hold long enough for another home tenant's activity notification to leave within it.
const RETRY_AFTER_SECONDS = 6;
// A queue its own pace takes six seconds to empty.
const LONG_QUEUE = 24;
// Answers so slow that one outlasts the half of the stuck time a pass gets, and a service that stays
// live although some are always in progress.
const STUCK_SECONDS = 10;
const SLOW_ANSWER_MS = 8_000;
const SLOW_QUEUE = 4;
const PROBES = 8;
const PROBE_INTERVAL_MS = 3_000;
// Long enough for the slow answers.
const LONG_TEST_MS = 90_000;
// Answers slower than the time after which a service with this setting is stuck.
const SHORT_STUCK_SECONDS = 1;
const STUCK_ANSWER_MS = 4_000;

function computeGaps(times: readonly number[]): number[] {
	return times.slice(1).map((at, index) => at - (times[index] ?? at));
}

describe('the pace that Microsoft allows the Teams app', () => {
	it('lets forty calls a second go at most, whatever the number of home tenants that call side by side, and four in each', async () => {
		const pace = makeActivityNotificationPace();
		const calls: { readonly tenantId: string; readonly at: number }[] = [];
		const callFor = async (tenantId: string): Promise<void> => {
			for (let index = 0; index < CALLS_IN_EACH; index += 1) {
				await pace.send(tenantId, async () => {
					calls.push({ tenantId, at: performance.now() });
					return { ok: true, value: null };
				});
			}
		};

		const tenantIds = Array.from({ length: CALLING_TENANTS }, () => randomUUID());
		await Promise.all(tenantIds.map(callFor));

		const gaps = computeGaps(calls.map(({ at }) => at));
		expect(gaps).toHaveLength(CALLING_TENANTS * CALLS_IN_EACH - 1);
		expect(gaps.filter((gap) => gap < APP_SPACING_MS - TIMER_SLACK_MS)).toEqual([]);
		const gapsOfTenants = tenantIds.flatMap((tenantId) =>
			computeGaps(calls.filter((call) => call.tenantId === tenantId).map(({ at }) => at))
		);
		expect(gapsOfTenants).toHaveLength(CALLING_TENANTS * (CALLS_IN_EACH - 1));
		expect(gapsOfTenants.filter((gap) => gap < TENANT_SPACING_MS - TIMER_SLACK_MS)).toEqual([]);
	});
});

// The pace of the activity notifications of a service of several home tenants (#497): the simulator
// plays Microsoft, and stamps each call it gets.
describe('the pace of activity notifications across home tenants', () => {
	const homeserver = useHomeserver();
	const services = useNotificationServices();

	const getLogGuard = (): LogGuard => services().logGuard;
	const startService = (overrides: ServiceEnv = {}): Promise<RegistryService> =>
		startRegistryService(services(), homeserver(), overrides);
	const pairColleague = (running: RegistryService): Promise<PairedColleague> =>
		pairInNewTenant(running, homeserver(), getLogGuard());

	const pushMessage = async (
		{ service }: RegistryService,
		{ pushkey }: PairedColleague
	): Promise<void> => {
		const answer = await postPush(service, makeMessagePush(pushkey, makeNewMessage(getLogGuard())));
		expect(answer.status).toBe(200);
	};

	const listAttemptsOf = async (
		{ service }: RegistryService,
		{ tenantId }: PairedColleague
	): Promise<ActivityNotificationAttempt[]> =>
		(await service.simulator.listAttempts()).filter((attempt) => attempt.tenantId === tenantId);

	// How long after a new push of theirs the Teams colleague's activity notification leaves.
	const measureWait = async (
		running: RegistryService,
		colleague: PairedColleague
	): Promise<number> => {
		const before = (await listAttemptsOf(running, colleague)).length;
		const pushedAt = Date.now();
		await pushMessage(running, colleague);
		const attempt = await waitForValue(
			async () => (await listAttemptsOf(running, colleague))[before] ?? null,
			'the activity notification to leave',
			{ intervalMs: 50 }
		);
		return attempt.at - pushedAt;
	};

	const waitForSent = async ({ service }: RegistryService, count: number): Promise<void> => {
		await waitUntil(
			async () => (await fetchActivityNotificationCount(service.metricsUrl, 'sent')) === count,
			`${count} activity notifications to be sent`
		);
	};

	it('keeps to four a second in each home tenant, and serves the home tenants side by side', async () => {
		const running = await startService();
		const colleagues: PairedColleague[] = [];
		for (let index = 0; index < PACED_TENANTS; index += 1) {
			colleagues.push(await pairColleague(running));
		}

		for (let index = 0; index < PACED_COUNT; index += 1) {
			await Promise.all(colleagues.map((colleague) => pushMessage(running, colleague)));
		}
		await waitForSent(running, PACED_TENANTS * PACED_COUNT);

		for (const colleague of colleagues) {
			const attempts = await listAttemptsOf(running, colleague);
			const gaps = computeGaps(attempts.map(({ at }) => at));
			expect(gaps).toHaveLength(PACED_COUNT - 1);
			expect(gaps.filter((gap) => gap < TENANT_SPACING_MS - CLOCK_SLACK_MS)).toEqual([]);
		}
		// One after the other, whatever their home tenant, each would wait the spacing.
		const attempts = await running.service.simulator.listAttempts();
		const lasted = (attempts.at(-1)?.at ?? 0) - (attempts[0]?.at ?? 0);
		expect(lasted).toBeLessThan((PACED_TENANTS * PACED_COUNT - 1) * TENANT_SPACING_MS);
	});

	it('holds, on a 429, the home tenant it came for until its Retry-After is over, and no other', async () => {
		const running = await startService();
		const { service } = running;
		const throttled = await pairColleague(running);
		const other = await pairColleague(running);
		await service.simulator.scriptFaults([
			{ kind: 'rate_limited', retryAfterSeconds: RETRY_AFTER_SECONDS }
		]);

		await pushMessage(running, throttled);
		await pushMessage(running, throttled);
		await waitUntil(
			async () => (await fetchTeamsRateLimitedCount(service.metricsUrl, SEND_OPERATION)) === 1,
			'Microsoft to throttle the app in the first home tenant'
		);
		expect(await measureWait(running, other)).toBeLessThan(PROMPT_MS);
		expect(await listAttemptsOf(running, throttled)).toHaveLength(1);

		await waitForSent(running, 3);
		const [refused, ...sent] = await listAttemptsOf(running, throttled);
		expect(refused?.fault).toBe('rate_limited');
		expect(sent.map(({ fault }) => fault)).toEqual([null, null]);
		const heldUntil = (refused?.at ?? 0) + RETRY_AFTER_SECONDS * 1_000 - CLOCK_SLACK_MS;
		expect(sent.filter(({ at }) => at < heldUntil)).toEqual([]);
	});

	it("sends a home tenant's activity notification at once while another's long queue goes at its own pace", async () => {
		const running = await startService();
		const busy = await pairColleague(running);
		const other = await pairColleague(running);

		for (let index = 0; index < LONG_QUEUE; index += 1) await pushMessage(running, busy);

		expect(await measureWait(running, other)).toBeLessThan(PROMPT_MS);
		expect((await listAttemptsOf(running, busy)).length).toBeLessThan(LONG_QUEUE);
	});

	// A pass ends the lane of a home tenant halfway to the stuck time, and it would last until its
	// slowest call were it to end with it: another home tenant is served at any moment nonetheless.
	it(
		'sends the activity notifications of a home tenant at once, and stays live, while Microsoft answers those of another slowly',
		async () => {
			const running = await startService({ WORKER_STUCK_SECONDS: String(STUCK_SECONDS) });
			const { service } = running;
			const slow = await pairColleague(running);
			const other = await pairColleague(running);
			await service.simulator.setDelay(SLOW_ANSWER_MS, slow.tenantId);
			for (let index = 0; index < SLOW_QUEUE; index += 1) await pushMessage(running, slow);

			const waits: number[] = [];
			const states: boolean[] = [];
			for (let index = 0; index < PROBES; index += 1) {
				await sleep(PROBE_INTERVAL_MS);
				waits.push(await measureWait(running, other));
				states.push(await isLive(service.httpUrl));
			}

			expect(waits.filter((wait) => wait >= PROMPT_MS)).toEqual([]);
			expect(states).toEqual(states.map(() => true));
			expect((await listAttemptsOf(running, slow)).length).toBeGreaterThan(1);
			// The service stops once nothing is in progress.
			await service.simulator.setDelay(0, slow.tenantId);
			await waitForSent(running, SLOW_QUEUE + PROBES);
		},
		LONG_TEST_MS
	);

	it("is not live while a home tenant's call lasts too long, although another's activity notifications go", async () => {
		const running = await startService({ WORKER_STUCK_SECONDS: String(SHORT_STUCK_SECONDS) });
		const { service } = running;
		const slow = await pairColleague(running);
		const other = await pairColleague(running);
		await service.simulator.setDelay(STUCK_ANSWER_MS, slow.tenantId);

		await pushMessage(running, slow);
		await waitUntil(async () => !(await isLive(service.httpUrl)), 'the service not to be live', {
			timeoutMs: STUCK_ANSWER_MS,
			intervalMs: 50
		});
		expect(await measureWait(running, other)).toBeLessThan(PROMPT_MS);
		await waitUntil(() => isLive(service.httpUrl), 'the service to be live again');
	});
});
