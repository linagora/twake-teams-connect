import { describe, expect, it } from 'vitest';

import {
	compareMonths,
	computeFirstMonth,
	computeMonthOf,
	computeMonthPage,
	computeOrganizationAccounts,
	computeOrganizationStatement,
	computePreviousMonth,
	computeStatementChange,
	computeStatementMonths,
	hasStatementFor,
	isMonthOver,
	type DatedBridge
} from '../src/platform/organization-statements.js';
import {
	computeStatements,
	type BilledPeriod,
	type BridgePeriod
} from '../src/platform/statements.js';

const DECEMBER = { year: 2026, month: 12 };
const NOW = new Date('2026-12-21T20:30:00Z');
const ALICE = '@alice:example.org';
const BOB = '@bob:example.org';
const CAROL = '@carol:example.org';

function makeBilledPeriod(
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

function makeBridge(
	id: string,
	organizationId: string,
	createdAt: string,
	deleted: boolean
): DatedBridge {
	return { id, organizationId, deleted, createdAt: new Date(createdAt) };
}

function makePeriod(
	bridgeId: string,
	matrixUserId: string,
	startedAt: string,
	endedAt: string | null = null
): BridgePeriod {
	return { bridgeId, ...makeBilledPeriod(matrixUserId, startedAt, endedAt) };
}

describe("an organization's billed internal users of a month", () => {
	const first = { id: 'first0000001', organizationId: 'org-north', deleted: true };
	const second = { id: 'second000001', organizationId: 'org-north', deleted: false };
	const other = { id: 'other0000001', organizationId: 'org-south', deleted: false };
	const empty = { id: 'empty0000001', organizationId: 'org-empty', deleted: true };

	it("counts once an internal user who has a link in two of the organization's bridges, a deleted one and the one made again", () => {
		const statements = computeStatements(
			[first, second, other],
			[
				{
					bridgeId: first.id,
					...makeBilledPeriod(ALICE, '2026-12-02T08:00:00Z', '2026-12-10T08:00:00Z')
				},
				{
					bridgeId: first.id,
					...makeBilledPeriod(BOB, '2026-12-03T08:00:00Z', '2026-12-10T08:00:00Z')
				},
				{ bridgeId: second.id, ...makeBilledPeriod(ALICE, '2026-12-10T08:00:00Z') },
				{ bridgeId: other.id, ...makeBilledPeriod(CAROL, '2026-12-04T08:00:00Z') }
			],
			DECEMBER
		);

		expect(computeOrganizationAccounts(statements)).toEqual(
			new Map([
				['org-north', [ALICE, BOB]],
				['org-south', [CAROL]]
			])
		);
	});

	it('counts once an internal user whose link ended and was made again in the same bridge', () => {
		const statements = computeStatements(
			[second],
			[
				{
					bridgeId: second.id,
					...makeBilledPeriod(ALICE, '2026-12-02T08:00:00Z', '2026-12-05T08:00:00Z')
				},
				{ bridgeId: second.id, ...makeBilledPeriod(ALICE, '2026-12-06T08:00:00Z') }
			],
			DECEMBER
		);

		expect(computeOrganizationAccounts(statements).get('org-north')).toEqual([ALICE]);
	});

	it('gives the accounts in their order, whatever the order of the bridges', () => {
		const statements = computeStatements(
			[second, first],
			[
				{ bridgeId: second.id, ...makeBilledPeriod(CAROL, '2026-12-10T08:00:00Z') },
				{
					bridgeId: first.id,
					...makeBilledPeriod(ALICE, '2026-12-02T08:00:00Z', '2026-12-10T08:00:00Z')
				},
				{ bridgeId: second.id, ...makeBilledPeriod(BOB, '2026-12-10T08:00:00Z') }
			],
			DECEMBER
		);

		expect(computeOrganizationAccounts(statements).get('org-north')).toEqual([ALICE, BOB, CAROL]);
	});

	it('has no line for an organization whose bridges are deleted and billed nobody', () => {
		const statements = computeStatements(
			[empty, second],
			[
				{
					bridgeId: empty.id,
					...makeBilledPeriod(ALICE, '2026-10-02T08:00:00Z', '2026-11-10T08:00:00Z')
				}
			],
			DECEMBER
		);

		expect([...computeOrganizationAccounts(statements).keys()]).toEqual(['org-north']);
	});
});

describe('who joined and who left since the month before', () => {
	it('tells who the month before did not have, and who it had that this month does not', () => {
		expect(computeStatementChange([ALICE, CAROL], [ALICE, BOB])).toEqual({
			joined: [CAROL],
			left: [BOB]
		});
	});

	it('tells nobody who left, and everybody who joined, where there is no month before', () => {
		expect(computeStatementChange([ALICE, BOB], [])).toEqual({ joined: [ALICE, BOB], left: [] });
	});

	it('tells nothing of a month that billed the same people', () => {
		expect(computeStatementChange([ALICE, BOB], [ALICE, BOB])).toEqual({ joined: [], left: [] });
	});
});

describe('the months of the statements, in UTC', () => {
	it('puts an instant in the month it falls in at Greenwich, not where the instant is written', () => {
		expect(computeMonthOf(new Date('2026-12-31T23:30:00-05:00'))).toEqual({ year: 2027, month: 1 });
		expect(computeMonthOf(new Date('2026-12-01T00:30:00+02:00'))).toEqual({
			year: 2026,
			month: 11
		});
		expect(computeMonthOf(new Date('2026-12-01T00:00:00Z'))).toEqual(DECEMBER);
	});

	it('goes back one month, and over a year', () => {
		expect(computePreviousMonth(DECEMBER)).toEqual({ year: 2026, month: 11 });
		expect(computePreviousMonth({ year: 2027, month: 1 })).toEqual(DECEMBER);
	});

	it('orders months', () => {
		expect(compareMonths({ year: 2026, month: 11 }, DECEMBER)).toBeLessThan(0);
		expect(compareMonths({ year: 2027, month: 1 }, DECEMBER)).toBeGreaterThan(0);
		expect(compareMonths(DECEMBER, { year: 2026, month: 12 })).toBe(0);
	});

	it('starts at the month of the earliest instant, and at none without one', () => {
		expect(
			computeFirstMonth(
				[new Date('2026-12-04T08:00:00Z'), new Date('2026-11-30T23:59:59Z')],
				DECEMBER
			)
		).toEqual({ year: 2026, month: 11 });
		expect(computeFirstMonth([], DECEMBER)).toBeNull();
	});

	it('never starts after the current month, whatever the clock of the database that stamped an instant', () => {
		expect(computeFirstMonth([new Date('2027-01-01T00:00:00.500Z')], DECEMBER)).toEqual(DECEMBER);
	});

	it('has a statement for the months from the first to the current, and no other', () => {
		const first = { year: 2026, month: 11 };
		const months = { firstMonth: first, currentMonth: DECEMBER };
		expect(hasStatementFor({ year: 2026, month: 10 }, months)).toBe(false);
		expect(hasStatementFor(first, months)).toBe(true);
		expect(hasStatementFor(DECEMBER, months)).toBe(true);
		expect(hasStatementFor({ year: 2027, month: 1 }, months)).toBe(false);
		expect(hasStatementFor(DECEMBER, { firstMonth: null, currentMonth: DECEMBER })).toBe(false);
	});

	it('is over once the next month has begun, and not before', () => {
		expect(isMonthOver({ year: 2026, month: 11 }, DECEMBER)).toBe(true);
		expect(isMonthOver(DECEMBER, DECEMBER)).toBe(false);
	});
});

describe("an organization's statement of a month", () => {
	// A bridge deleted at the end of November and made again, whose people stay the same but one.
	const bridges = [
		makeBridge('first0000001', 'org-north', '2026-11-02T08:00:00Z', true),
		makeBridge('second000001', 'org-north', '2026-12-10T08:00:00Z', false),
		makeBridge('other0000001', 'org-south', '2026-12-05T08:00:00Z', false)
	];
	const periods = [
		makePeriod('first0000001', ALICE, '2026-11-03T08:00:00Z', '2026-12-10T08:00:00Z'),
		makePeriod('first0000001', BOB, '2026-11-03T08:00:00Z', '2026-11-20T08:00:00Z'),
		makePeriod('second000001', ALICE, '2026-12-10T08:00:00Z'),
		makePeriod('second000001', CAROL, '2026-12-12T08:00:00Z'),
		makePeriod('other0000001', BOB, '2026-12-06T08:00:00Z')
	];
	const source = { bridges, periods };

	it('counts a person once over the bridges, and tells who joined and who left since the month before', () => {
		expect(computeOrganizationStatement(source, 'org-north', DECEMBER, NOW)).toEqual({
			month: DECEMBER,
			isOver: false,
			accounts: [ALICE, CAROL],
			previous: { month: { year: 2026, month: 11 }, accounts: [ALICE, BOB] },
			joined: [CAROL],
			left: [BOB]
		});
	});

	it('has no month before for the first month, which is over, and tells everybody joined', () => {
		expect(
			computeOrganizationStatement(source, 'org-north', { year: 2026, month: 11 }, NOW)
		).toEqual({
			month: { year: 2026, month: 11 },
			isOver: true,
			accounts: [ALICE, BOB],
			previous: null,
			joined: [ALICE, BOB],
			left: []
		});
	});

	it('keeps the people of other organizations out of it', () => {
		expect(computeOrganizationStatement(source, 'org-south', DECEMBER, NOW)?.accounts).toEqual([
			BOB
		]);
	});

	it('has no statement for a month before the first or after the current, or for an organization without a bridge', () => {
		expect(
			computeOrganizationStatement(source, 'org-north', { year: 2026, month: 10 }, NOW)
		).toBeNull();
		expect(
			computeOrganizationStatement(source, 'org-north', { year: 2027, month: 1 }, NOW)
		).toBeNull();
		expect(computeOrganizationStatement(source, 'org-nowhere', DECEMBER, NOW)).toBeNull();
	});

	it('starts at a link older than the bridge that holds it, which a statement would bill', () => {
		const older = {
			bridges: [makeBridge('older0000001', 'org-east', '2026-12-02T08:00:00Z', false)],
			periods: [makePeriod('older0000001', ALICE, '2026-10-15T08:00:00Z')]
		};

		expect(
			computeOrganizationStatement(older, 'org-east', { year: 2026, month: 10 }, NOW)?.accounts
		).toEqual([ALICE]);
	});
});

describe("the months that have a statement, and the platform's month of every organization", () => {
	const bridges = [
		makeBridge('gone00000001', 'org-gone', '2026-10-01T08:00:00Z', true),
		makeBridge('east00000001', 'org-east', '2026-11-05T08:00:00Z', true),
		makeBridge('north0000001', 'org-north', '2026-11-02T08:00:00Z', true),
		makeBridge('north0000002', 'org-north', '2026-12-10T08:00:00Z', false),
		makeBridge('south0000001', 'org-south', '2026-12-05T08:00:00Z', false),
		makeBridge('west00000001', 'org-west', '2026-12-01T08:00:00Z', false)
	];
	const periods = [
		makePeriod('gone00000001', ALICE, '2026-10-02T08:00:00Z', '2026-10-20T08:00:00Z'),
		makePeriod('east00000001', BOB, '2026-11-06T08:00:00Z', '2026-11-25T08:00:00Z'),
		makePeriod('north0000001', ALICE, '2026-11-03T08:00:00Z', '2026-12-10T08:00:00Z'),
		makePeriod('north0000001', BOB, '2026-11-03T08:00:00Z', '2026-11-20T08:00:00Z'),
		makePeriod('north0000002', ALICE, '2026-12-10T08:00:00Z'),
		makePeriod('north0000002', CAROL, '2026-12-12T08:00:00Z'),
		makePeriod('south0000001', BOB, '2026-12-06T08:00:00Z')
	];
	const source = { bridges, periods };

	it('starts at the earliest bridge or link of the organization, or of the platform', () => {
		expect(computeStatementMonths(source, 'org-north', NOW)).toEqual({
			firstMonth: { year: 2026, month: 11 },
			currentMonth: DECEMBER
		});
		expect(computeStatementMonths(source, 'org-south', NOW).firstMonth).toEqual(DECEMBER);
		expect(computeStatementMonths(source, null, NOW).firstMonth).toEqual({
			year: 2026,
			month: 10
		});
		expect(computeStatementMonths(source, 'org-nowhere', NOW).firstMonth).toBeNull();
	});

	it('has a line for each organization billed in the month or the month before, and for each with a bridge that is not deleted', () => {
		expect(computeMonthPage(source, DECEMBER, NOW)).toEqual({
			month: DECEMBER,
			isOver: false,
			previousMonth: { year: 2026, month: 11 },
			lines: [
				{
					organizationId: 'org-east',
					billedInternalUsers: 0,
					previousBilledInternalUsers: 1,
					joined: 0,
					left: 1
				},
				{
					organizationId: 'org-north',
					billedInternalUsers: 2,
					previousBilledInternalUsers: 2,
					joined: 1,
					left: 1
				},
				{
					organizationId: 'org-south',
					billedInternalUsers: 1,
					previousBilledInternalUsers: 0,
					joined: 1,
					left: 0
				},
				{
					organizationId: 'org-west',
					billedInternalUsers: 0,
					previousBilledInternalUsers: 0,
					joined: 0,
					left: 0
				}
			]
		});
	});

	it('keeps a deleted bridge of the month before in the line of its organization', () => {
		const page = computeMonthPage(source, { year: 2026, month: 11 }, NOW);

		expect(page?.isOver).toBe(true);
		expect(page?.lines.find(({ organizationId }) => organizationId === 'org-gone')).toEqual({
			organizationId: 'org-gone',
			billedInternalUsers: 0,
			previousBilledInternalUsers: 1,
			joined: 0,
			left: 1
		});
	});

	it('has no line for an organization in the months before its first, though it has a bridge, so that each line has a statement', () => {
		const page = computeMonthPage(source, { year: 2026, month: 11 }, NOW);

		// org-south and org-west made their bridges in December.
		expect(page?.lines.map(({ organizationId }) => organizationId)).toEqual([
			'org-east',
			'org-gone',
			'org-north'
		]);
		for (const { organizationId } of page?.lines ?? []) {
			expect(
				computeOrganizationStatement(source, organizationId, { year: 2026, month: 11 }, NOW)
			).not.toBeNull();
		}
		for (const organizationId of ['org-south', 'org-west']) {
			expect(
				computeOrganizationStatement(source, organizationId, { year: 2026, month: 11 }, NOW)
			).toBeNull();
		}
	});

	it('has no month before for the first month of the platform, whose people all joined', () => {
		const page = computeMonthPage(source, { year: 2026, month: 10 }, NOW);

		expect(page?.previousMonth).toBeNull();
		expect(page?.lines.find(({ organizationId }) => organizationId === 'org-gone')).toEqual({
			organizationId: 'org-gone',
			billedInternalUsers: 1,
			previousBilledInternalUsers: 0,
			joined: 1,
			left: 0
		});
	});

	it('has no page before the first month or after the current, and none for a platform without a bridge', () => {
		expect(computeMonthPage(source, { year: 2026, month: 9 }, NOW)).toBeNull();
		expect(computeMonthPage(source, { year: 2027, month: 1 }, NOW)).toBeNull();
		expect(computeMonthPage({ bridges: [], periods: [] }, DECEMBER, NOW)).toBeNull();
	});
});
