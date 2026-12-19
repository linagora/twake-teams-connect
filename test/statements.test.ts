import { describe, expect, it } from 'vitest';

import {
	computeBilledInternalUsers,
	computeMonthBounds,
	computeStatements,
	parseMonth,
	type BilledPeriod
} from '../src/platform/statements.js';

const DECEMBER = { year: 2026, month: 12 };
const ALICE = '@alice:example.org';
const BOB = '@bob:example.org';

function period(
	matrixUserId: string,
	startedAt: string,
	endedAt: string | null = null
): BilledPeriod {
	return {
		matrixUserId,
		startedAt: new Date(startedAt),
		endedAt: endedAt === null ? null : new Date(endedAt)
	};
}

describe('the billed internal users of a month', () => {
	it('bills an internal user whose link started before the month and still runs', () => {
		expect(computeBilledInternalUsers([period(ALICE, '2026-10-03T08:00:00Z')], DECEMBER)).toEqual([
			ALICE
		]);
	});

	it('bills an internal user whose link started before the month and ended after it', () => {
		expect(
			computeBilledInternalUsers(
				[period(ALICE, '2026-11-20T08:00:00Z', '2027-01-05T08:00:00Z')],
				DECEMBER
			)
		).toEqual([ALICE]);
	});

	it('bills an internal user whose link ended during the month, or started on its last instant', () => {
		expect(
			computeBilledInternalUsers(
				[
					period(ALICE, '2026-11-20T08:00:00Z', '2026-12-01T00:00:00.001Z'),
					period(BOB, '2026-12-31T23:59:59.999Z')
				],
				DECEMBER
			)
		).toEqual([ALICE, BOB]);
	});

	it('bills nobody whose link ended at the month’s first instant, or started at the next month’s', () => {
		expect(
			computeBilledInternalUsers(
				[
					period(ALICE, '2026-11-20T08:00:00Z', '2026-12-01T00:00:00Z'),
					period(BOB, '2027-01-01T00:00:00Z')
				],
				DECEMBER
			)
		).toEqual([]);
	});

	it('bills once an internal user with links in several tenants, one of them ended, in the order of their accounts', () => {
		expect(
			computeBilledInternalUsers(
				[
					period(BOB, '2026-12-02T08:00:00Z'),
					period(ALICE, '2026-12-03T08:00:00Z', '2026-12-04T08:00:00Z'),
					period(ALICE, '2026-12-05T08:00:00Z'),
					period(ALICE, '2026-06-01T08:00:00Z')
				],
				DECEMBER
			)
		).toEqual([ALICE, BOB]);
	});

	it('counts months in UTC: a link that ended on the evening of 30 November in New York ended in December', () => {
		expect(
			computeBilledInternalUsers(
				[period(ALICE, '2026-11-02T08:00:00Z', '2026-11-30T20:00:00-05:00')],
				DECEMBER
			)
		).toEqual([ALICE]);
	});
});

describe('a month', () => {
	it('reads YYYY-MM, and nothing else', () => {
		expect(parseMonth('2026-12')).toEqual(DECEMBER);
		expect(parseMonth('2027-01')).toEqual({ year: 2027, month: 1 });
		for (const text of [
			'2026-13',
			'2026-00',
			'2026-1',
			'26-12',
			'0099-01',
			'2026-12-01',
			'2026/12',
			''
		]) {
			expect(parseMonth(text)).toBeNull();
		}
	});

	it('runs from its first instant until the next month’s, in UTC', () => {
		expect(computeMonthBounds(DECEMBER)).toEqual({
			start: new Date('2026-12-01T00:00:00Z'),
			end: new Date('2027-01-01T00:00:00Z')
		});
	});
});

describe("the bridges' statements of a month", () => {
	const north = { id: 'north0000001', organizationId: 'org-north', deleted: false };
	const south = { id: 'south0000001', organizationId: 'org-south', deleted: false };
	const gone = { id: 'gone00000001', organizationId: 'org-gone', deleted: true };
	const left = { id: 'left00000001', organizationId: 'org-left', deleted: true };

	it("counts each bridge's internal users apart, keeps a deleted bridge that billed some, and leaves out one that billed none", () => {
		const statements = computeStatements(
			[north, south, gone, left],
			[
				{ bridgeId: north.id, ...period(ALICE, '2026-12-02T08:00:00Z') },
				{ bridgeId: south.id, ...period(BOB, '2026-12-02T08:00:00Z') },
				{ bridgeId: south.id, ...period(ALICE, '2026-11-02T08:00:00Z', '2026-11-30T08:00:00Z') },
				{ bridgeId: gone.id, ...period(BOB, '2026-11-02T08:00:00Z', '2026-12-10T08:00:00Z') },
				{ bridgeId: left.id, ...period(ALICE, '2026-10-02T08:00:00Z', '2026-11-10T08:00:00Z') }
			],
			DECEMBER
		);

		expect(statements).toEqual([
			{
				bridgeId: north.id,
				organizationId: 'org-north',
				billedInternalUsers: 1,
				matrixUserIds: [ALICE]
			},
			{
				bridgeId: south.id,
				organizationId: 'org-south',
				billedInternalUsers: 1,
				matrixUserIds: [BOB]
			},
			{
				bridgeId: gone.id,
				organizationId: 'org-gone',
				billedInternalUsers: 1,
				matrixUserIds: [BOB]
			}
		]);
	});

	it('gives a bridge that billed none its statement, empty', () => {
		expect(computeStatements([north], [], DECEMBER)).toEqual([
			{ bridgeId: north.id, organizationId: 'org-north', billedInternalUsers: 0, matrixUserIds: [] }
		]);
	});
});
