// A month of the statements, in UTC.
export interface Month {
	readonly year: number;
	// 1 for January, 12 for December.
	readonly month: number;
}

// A link's period, as a statement reads it: from the instant the link was made until, without it,
// the instant it ended, or still open.
export interface BilledPeriod {
	readonly matrixUserId: string;
	readonly startedAt: Date;
	readonly endedAt: Date | null;
}

// A period of one of the platform's bridges.
export type BridgePeriod = BilledPeriod & { readonly bridgeId: string };

// A month written YYYY-MM, or null for anything else. Its year has four digits from 1000 on, which
// Date.UTC takes as it is, where it reads 0 to 99 as 1900 to 1999.
export function parseMonth(text: string): Month | null {
	const match = /^([1-9]\d{3})-(0[1-9]|1[0-2])$/.exec(text);
	if (match === null) return null;
	return { year: Number(match[1]), month: Number(match[2]) };
}

export function formatMonth({ year, month }: Month): string {
	return `${year}-${String(month).padStart(2, '0')}`;
}

// The month's first instant, and the next month's.
export function computeMonthBounds({ year, month }: Month): { start: Date; end: Date } {
	return { start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1)) };
}

// The Matrix accounts of the month's billed internal users, in their order, each once: those with
// a link, broken or not, at some instant of the month, which one of their periods overlaps.
export function computeBilledInternalUsers(
	periods: readonly BilledPeriod[],
	month: Month
): string[] {
	const { start, end } = computeMonthBounds(month);
	const billed = new Set(
		periods
			.filter(
				({ startedAt, endedAt }) =>
					startedAt.getTime() < end.getTime() &&
					(endedAt === null || endedAt.getTime() > start.getTime())
			)
			.map(({ matrixUserId }) => matrixUserId)
	);
	return [...billed].sort();
}

// A bridge, as its statement names it.
export interface StatementBridge {
	readonly id: string;
	readonly organizationId: string;
	readonly deleted: boolean;
}

// The month's billed internal users of a bridge: their count, and their Matrix accounts.
export interface BridgeStatement {
	readonly bridgeId: string;
	readonly organizationId: string;
	readonly billedInternalUsers: number;
	readonly matrixUserIds: readonly string[];
}

export function computeBridgeStatement(
	bridge: StatementBridge,
	periods: readonly BilledPeriod[],
	month: Month
): BridgeStatement {
	const matrixUserIds = computeBilledInternalUsers(periods, month);
	return {
		bridgeId: bridge.id,
		organizationId: bridge.organizationId,
		billedInternalUsers: matrixUserIds.length,
		matrixUserIds
	};
}

// The month's statement of each bridge that is not deleted, and of each deleted one that billed
// internal users that month, in the order of the bridges.
export function computeStatements(
	bridges: readonly StatementBridge[],
	periods: readonly BridgePeriod[],
	month: Month
): BridgeStatement[] {
	return bridges.flatMap((bridge) => {
		const statement = computeBridgeStatement(
			bridge,
			periods.filter(({ bridgeId }) => bridgeId === bridge.id),
			month
		);
		return bridge.deleted && statement.billedInternalUsers === 0 ? [] : [statement];
	});
}
