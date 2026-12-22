import { setTimeout as sleep } from 'node:timers/promises';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { TRACE_ERASURE_INTERVAL_MS } from '../src/platform/trace/erasure.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { saveCopiedLinkPeriods } from './harness/link-periods.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { formatMonth, startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	COMMAND_LINE_AUTHOR,
	DAY_MS,
	daysAgo,
	fetchTraceIds,
	saveTraceRecords
} from './harness/trace-records.js';
import { waitUntil } from './harness/wait.js';

// The platform erases the records of its trace that are older than twelve months, counted from the
// moment it looks, every hour, and the statements, which are worked out from the bridges' link
// periods, keep what they count.
const ORGANIZATION = 'org-erasure';
// The advisory lock under which a pass of the erasure runs, copied from src/platform/trace/erasure.ts
// as the harness copies the inbox worker's: a test that holds it shows a pass that is not alone.
const ERASURE_LOCK = 'twake-teams-connect:platform-trace-erasure';
const HOUR_MS = 3_600_000;

// The instant that many calendar months before another, in UTC, with a day of the month that the
// month before does not have taken as its last day.
function monthsBefore(instant: Date, months: number): Date {
	const target = new Date(instant);
	target.setUTCDate(1);
	target.setUTCMonth(target.getUTCMonth() - months);
	const lastDay = new Date(
		Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)
	).getUTCDate();
	target.setUTCDate(Math.min(instant.getUTCDate(), lastDay));
	return target;
}

describe('the erasure of the trace after twelve months', () => {
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	const makeRecord = (at: Date, organizationId: string | null = null) => ({
		at,
		author: COMMAND_LINE_AUTHOR,
		organizationId,
		action: 'allowlist.set',
		outcome: 'done'
	});
	const waitForErasure = (id: number, description: string): Promise<void> =>
		waitUntil(async () => !(await fetchTraceIds(platform.databaseUrl)).includes(id), description, {
			timeoutMs: 30_000
		});

	beforeAll(async () => {
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: 'erasure.example.com' }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: 'erasure.example.com',
			homeserverUrl: 'http://chat-org-erasure-twake-synapse.saas-a.svc:8008',
			twakeChatUrl: 'https://chat.erasure.example.com'
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { id: string }).id;
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		expect(failures).toEqual([]);
	});

	it('erases a record of thirteen months and keeps one of eleven, as the platform starts, and tells how many in its log', async () => {
		const now = new Date();
		const [twoYears = 0, thirteenMonths = 0, elevenMonths = 0, fiveDays = 0] =
			await saveTraceRecords(platform.databaseUrl, [
				makeRecord(monthsBefore(now, 24)),
				makeRecord(monthsBefore(now, 13)),
				makeRecord(monthsBefore(now, 11)),
				makeRecord(daysAgo(5))
			]);

		await platform.restart();

		await waitUntil(
			async () => platform.findLogLines('trace records erased').some(({ erased }) => erased === 2),
			'the platform to tell it erased two records',
			{ timeoutMs: 30_000 }
		);
		const kept = await fetchTraceIds(platform.databaseUrl);
		expect([twoYears, thirteenMonths].filter((id) => kept.includes(id))).toEqual([]);
		expect(kept).toContain(elevenMonths);
		expect(kept).toContain(fiveDays);
	}, 120_000);

	it('counts the twelve months from now and not from the start of a month, and not as a number of days', async () => {
		const cutoff = monthsBefore(new Date(), 12);
		const [older = 0, newer = 0] = await saveTraceRecords(platform.databaseUrl, [
			makeRecord(new Date(cutoff.getTime() - 12 * HOUR_MS)),
			makeRecord(new Date(cutoff.getTime() + 12 * HOUR_MS))
		]);

		await platform.restart();

		await waitForErasure(older, 'the record just over twelve months old to go');
		expect(await fetchTraceIds(platform.databaseUrl)).toContain(newer);
	}, 120_000);

	it('leaves the statements as they were, which are worked out from the link periods and read no record of the trace', async () => {
		const now = new Date();
		const thisMonth = formatMonth(now);
		const lastMonth = formatMonth(
			new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
		);
		await saveCopiedLinkPeriods(platform.databaseUrl, [
			{
				bridgeId,
				matrixUserId: '@ana:erasure.example.com',
				startedAt: new Date(now.getTime() - 400 * DAY_MS),
				endedAt: null
			},
			{
				bridgeId,
				matrixUserId: '@ben:erasure.example.com',
				startedAt: new Date(now.getTime() - 500 * DAY_MS),
				endedAt: new Date(now.getTime() - 380 * DAY_MS)
			}
		]);
		const readStatements = async () => ({
			thisMonth: await platform.callApi('GET', `/statements/${thisMonth}`),
			lastMonth: await platform.callApi('GET', `/statements/${lastMonth}`),
			bridge: await platform.callApi('GET', `/bridges/${bridgeId}/statements/${thisMonth}`)
		});
		const before = await readStatements();
		expect(before.thisMonth.body).toMatchObject({
			bridges: [{ bridgeId, billedInternalUsers: 1, matrixUserIds: ['@ana:erasure.example.com'] }]
		});
		const [old = 0] = await saveTraceRecords(platform.databaseUrl, [
			makeRecord(monthsBefore(now, 14), ORGANIZATION)
		]);

		await platform.restart();
		await waitForErasure(old, 'the old record of the bridge to go');

		expect(await readStatements()).toEqual(before);
	}, 120_000);

	it('erases nothing while another instance holds the lock of the erasure, and erases once it is free', async () => {
		const [old = 0] = await saveTraceRecords(platform.databaseUrl, [
			makeRecord(monthsBefore(new Date(), 14))
		]);
		const holder = postgres(platform.databaseUrl, { max: 1, onnotice: () => undefined });
		try {
			await holder`select pg_advisory_lock(hashtextextended(${ERASURE_LOCK}, 0))`;

			await platform.restart();
			await sleep(3_000);

			expect(await fetchTraceIds(platform.databaseUrl)).toContain(old);
		} finally {
			await holder.end();
		}

		await platform.restart();

		await waitForErasure(old, 'the old record to go once the lock is free');
	}, 120_000);

	// The worker waits a whole interval after a pass that fails or finds the lock taken, so a record
	// is erased within a day of its twelve months only if two intervals fit in a day.
	it('runs often enough that a pass that fails still leaves the record inside the day', () => {
		expect(TRACE_ERASURE_INTERVAL_MS * 2).toBeLessThanOrEqual(24 * HOUR_MS);
	});
});
