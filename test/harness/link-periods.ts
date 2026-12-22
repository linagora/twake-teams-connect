import { randomUUID } from 'node:crypto';
import postgres from 'postgres';

import { formatMonth } from './platform.js';

// A link's period as the platform's own table copies it, which the statements read.
export interface CopiedLinkPeriod {
	readonly bridgeId: string;
	readonly matrixUserId: string;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

// Writes the periods in the platform's database, as its copy of a running bridge's would, for a
// test that needs a statement and has no running bridge.
export async function saveCopiedLinkPeriods(
	platformUrl: string,
	periods: readonly CopiedLinkPeriod[]
): Promise<void> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		for (const period of periods) {
			await sql`
				insert into platform.link_periods
					(bridge_id, period_id, matrix_user_id, tenant_id, started_at, ended_at)
				values
					(${period.bridgeId}, ${randomUUID()}, ${period.matrixUserId}, ${randomUUID()},
					 ${period.startedAt}, ${period.endedAt})
			`;
		}
	} finally {
		await sql.end();
	}
}

// Takes the periods away that a test put in for a bridge, once it has read what they make, so that
// the answers of the tests that follow count what the earlier ones did before.
export async function clearLinkPeriods(platformUrl: string, bridgeId: string): Promise<void> {
	const sql = postgres(platformUrl, { max: 1, onnotice: () => undefined });
	try {
		await sql`delete from platform.link_periods where bridge_id = ${bridgeId}`;
	} finally {
		await sql.end({ timeout: 5 });
	}
}

// The months a test reads on the platform's own clock: this month and the one before, in UTC, with
// instants in each.
export interface TestMonths {
	readonly current: string;
	readonly previous: string;
	// Just after this month began, so that it is never in the future.
	readonly startOfCurrent: Date;
	// The day (1 to 28) of the month before, at 08:00 UTC.
	readonly inPrevious: (day: number) => Date;
}

export function makeTestMonths(now: Date = new Date()): TestMonths {
	const year = now.getUTCFullYear();
	const month = now.getUTCMonth();
	return {
		current: formatMonth(now),
		previous: formatMonth(new Date(Date.UTC(year, month - 1, 1))),
		startOfCurrent: new Date(Date.UTC(year, month, 1, 0, 0, 1)),
		inPrevious: (day) => new Date(Date.UTC(year, month - 1, day, 8))
	};
}

// The month before the one that is written, YYYY-MM.
export function formatMonthBefore(month: string): string {
	const [year = 0, number = 1] = month.split('-').map(Number);
	return formatMonth(new Date(Date.UTC(year, number - 2, 1)));
}

// The month after the one that is written, YYYY-MM.
export function formatMonthAfter(month: string): string {
	const [year = 0, number = 1] = month.split('-').map(Number);
	return formatMonth(new Date(Date.UTC(year, number, 1)));
}
