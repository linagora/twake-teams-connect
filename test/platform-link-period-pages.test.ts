import { describe, expect, it } from 'vitest';

import type { LinkPeriod } from '../src/modules/link/periods.js';
import {
	copyLinkPeriodPages,
	TooManyLinkPeriodsError
} from '../src/platform/bridges/link-periods.js';

// The copy of a bridge's link periods into the platform's database, which holds a page of them at a
// time and as many as a bridge may have, whatever its database says it holds.

function makePeriods(count: number): LinkPeriod[] {
	return Array.from({ length: count }, (_, index) => ({
		id: String(index).padStart(8, '0'),
		matrixUserId: `@person${String(index)}:example.com`,
		tenantId: '00000000-0000-4000-8000-000000000000',
		startedAt: new Date(0),
		endedAt: null
	}));
}

// A database that gives its periods by id, a page after the id it is given.
function makeScene(periods: readonly LinkPeriod[]) {
	const fetches: (string | null)[] = [];
	const saved: LinkPeriod[][] = [];
	return {
		fetches,
		saved,
		fetchPage: async (after: string | null, size: number): Promise<LinkPeriod[]> => {
			fetches.push(after);
			return periods.filter((period) => after === null || period.id > after).slice(0, size);
		},
		savePage: async (page: readonly LinkPeriod[]): Promise<void> => {
			saved.push([...page]);
		}
	};
}

describe("the copy of a bridge's link periods", () => {
	it('reads a page after the last of the one before and saves it before it reads the next', async () => {
		const periods = makePeriods(12);
		const scene = makeScene(periods);

		const copied = await copyLinkPeriodPages(scene.fetchPage, scene.savePage, {
			pageSize: 5,
			most: 100
		});

		expect(copied).toBe(12);
		expect(scene.saved.map((page) => page.length)).toEqual([5, 5, 2]);
		expect(scene.saved.flat()).toEqual(periods);
		expect(scene.fetches).toEqual([null, periods[4]?.id, periods[9]?.id]);
	});

	it('reads one more page when the last was full, and none past a page that is not', async () => {
		const full = makeScene(makePeriods(10));
		const empty = makeScene([]);

		expect(
			await copyLinkPeriodPages(full.fetchPage, full.savePage, { pageSize: 5, most: 100 })
		).toBe(10);
		expect(
			await copyLinkPeriodPages(empty.fetchPage, empty.savePage, { pageSize: 5, most: 100 })
		).toBe(0);

		expect(full.fetches).toHaveLength(3);
		expect(empty.fetches).toHaveLength(1);
	});

	it('fails, keeping no more than it copies, once the database holds more periods than that', async () => {
		const scene = makeScene(makePeriods(1_000));

		const failure: unknown = await copyLinkPeriodPages(scene.fetchPage, scene.savePage, {
			pageSize: 4,
			most: 10
		}).then(
			() => null,
			(error: unknown) => error
		);

		expect(failure).toBeInstanceOf(TooManyLinkPeriodsError);
		expect(scene.saved.flat().length).toBeLessThanOrEqual(10);
		expect(scene.fetches.length).toBeLessThanOrEqual(4);
	});

	it('copies as many periods as it may, exactly', async () => {
		const scene = makeScene(makePeriods(10));

		expect(
			await copyLinkPeriodPages(scene.fetchPage, scene.savePage, { pageSize: 4, most: 10 })
		).toBe(10);
	});
});
