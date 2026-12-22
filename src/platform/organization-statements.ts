import {
	computeStatements,
	type BridgePeriod,
	type BridgeStatement,
	type Month,
	type StatementBridge
} from './statements.js';

// A bridge as the organization's statements read it: with the instant it was made, which they
// start from.
export interface DatedBridge extends StatementBridge {
	readonly createdAt: Date;
}

// What the statements are computed from: the platform's bridges, the deleted ones too, and the link
// periods copied from their databases.
export interface StatementSource {
	readonly bridges: readonly DatedBridge[];
	readonly periods: readonly BridgePeriod[];
}

// An organization's month: who was billed, the month before's, and what changed between them.
export interface OrganizationStatement {
	readonly month: Month;
	readonly isOver: boolean;
	readonly accounts: readonly string[];
	// Null for the organization's first month, which has no month before it.
	readonly previous: { readonly month: Month; readonly accounts: readonly string[] } | null;
	readonly joined: readonly string[];
	readonly left: readonly string[];
}

// The months that have a statement: from the first, null while nothing was ever made, to the current.
export interface StatementMonths {
	readonly firstMonth: Month | null;
	readonly currentMonth: Month;
}

// One organization's line of a month's page: counts, not people.
export interface MonthLine {
	readonly organizationId: string;
	readonly billedInternalUsers: number;
	readonly previousBilledInternalUsers: number;
	readonly joined: number;
	readonly left: number;
}

// Every organization's month, one line each.
export interface MonthPage {
	readonly month: Month;
	readonly isOver: boolean;
	// Null for the first month of the platform's statements.
	readonly previousMonth: Month | null;
	readonly lines: readonly MonthLine[];
}

// The Matrix accounts of each organization's billed internal users in the month, in their order,
// each once whatever the number of its bridges (a deleted one included) and of its links. The
// statements are those of `computeStatements`, which stays the one place that counts.
export function computeOrganizationAccounts(
	statements: readonly BridgeStatement[]
): Map<string, string[]> {
	const accounts = new Map<string, Set<string>>();
	for (const { organizationId, matrixUserIds } of statements) {
		const organization = accounts.get(organizationId) ?? new Set<string>();
		for (const matrixUserId of matrixUserIds) organization.add(matrixUserId);
		accounts.set(organizationId, organization);
	}
	return new Map(
		[...accounts].map(([organizationId, organization]) => [
			organizationId,
			[...organization].sort()
		])
	);
}

// What a month has that the month before did not, and the reverse. Where there is no month before,
// nobody was billed before it: everybody joined and nobody left.
export function computeStatementChange(
	current: readonly string[],
	previous: readonly string[]
): { joined: string[]; left: string[] } {
	const before = new Set(previous);
	const now = new Set(current);
	return {
		joined: current.filter((matrixUserId) => !before.has(matrixUserId)),
		left: previous.filter((matrixUserId) => !now.has(matrixUserId))
	};
}

// The month an instant falls in at Greenwich, as the statements read months.
export function computeMonthOf(instant: Date): Month {
	return { year: instant.getUTCFullYear(), month: instant.getUTCMonth() + 1 };
}

export function computePreviousMonth({ year, month }: Month): Month {
	return month === 1 ? { year: year - 1, month: 12 } : { year, month: month - 1 };
}

// Negative for a month before the other, positive for one after it.
export function compareMonths(one: Month, other: Month): number {
	return one.year - other.year || one.month - other.month;
}

// The month the statements start at: that of the earliest instant at which a bridge was made or a
// link began, or null when there is none. A clock that is ahead of the platform's own, a
// database's, does not start them after the current month.
export function computeFirstMonth(instants: readonly Date[], current: Month): Month | null {
	const first = instants.map(computeMonthOf).sort(compareMonths)[0];
	if (first === undefined) return null;
	return compareMonths(first, current) > 0 ? current : first;
}

// A month has a statement from the first month to the current one, and not before or after.
export function hasStatementFor(
	month: Month,
	{ firstMonth, currentMonth }: StatementMonths
): boolean {
	return (
		firstMonth !== null &&
		compareMonths(month, firstMonth) >= 0 &&
		compareMonths(month, currentMonth) <= 0
	);
}

// A month is over once the current one has begun: the current month's statement is still moving.
export function isMonthOver(month: Month, current: Month): boolean {
	return compareMonths(month, current) < 0;
}

// The bridges of one organization and their periods, or all of them for null.
function selectOrganization(
	source: StatementSource,
	organizationId: string | null
): StatementSource {
	if (organizationId === null) return source;
	const bridges = source.bridges.filter((bridge) => bridge.organizationId === organizationId);
	const bridgeIds = new Set(bridges.map(({ id }) => id));
	return { bridges, periods: source.periods.filter(({ bridgeId }) => bridgeIds.has(bridgeId)) };
}

// The instants at which each organization made a bridge, deleted ones included, or a link began.
function listInstantsByOrganization(source: StatementSource): Map<string, Date[]> {
	const organizationOf = new Map(
		source.bridges.map(({ id, organizationId }) => [id, organizationId])
	);
	const instants = new Map<string, Date[]>();
	const add = (organizationId: string, instant: Date): void => {
		const same = instants.get(organizationId);
		if (same === undefined) instants.set(organizationId, [instant]);
		else same.push(instant);
	};
	for (const { organizationId, createdAt } of source.bridges) add(organizationId, createdAt);
	for (const { bridgeId, startedAt } of source.periods) {
		const organizationId = organizationOf.get(bridgeId);
		if (organizationId !== undefined) add(organizationId, startedAt);
	}
	return instants;
}

// The months that have a statement for one organization, or for all of them with null.
export function computeStatementMonths(
	source: StatementSource,
	organizationId: string | null,
	now: Date
): StatementMonths {
	const instants = listInstantsByOrganization(source);
	const currentMonth = computeMonthOf(now);
	return {
		firstMonth: computeFirstMonth(
			organizationId === null
				? [...instants.values()].flat()
				: (instants.get(organizationId) ?? []),
			currentMonth
		),
		currentMonth
	};
}

// The Matrix accounts billed in a month, by organization.
function computeMonthAccounts(source: StatementSource, month: Month): Map<string, string[]> {
	return computeOrganizationAccounts(computeStatements(source.bridges, source.periods, month));
}

// The organization's statement of the month, or null where it has none: before its first month,
// after the current one, or when it never had a bridge.
export function computeOrganizationStatement(
	source: StatementSource,
	organizationId: string,
	month: Month,
	now: Date
): OrganizationStatement | null {
	const months = computeStatementMonths(source, organizationId, now);
	if (!hasStatementFor(month, months)) return null;
	const own = selectOrganization(source, organizationId);
	const computeAccounts = (accountsMonth: Month): string[] =>
		computeMonthAccounts(own, accountsMonth).get(organizationId) ?? [];
	const accounts = computeAccounts(month);
	const monthBefore = computePreviousMonth(month);
	const previous = hasStatementFor(monthBefore, months)
		? { month: monthBefore, accounts: computeAccounts(monthBefore) }
		: null;
	return {
		month,
		isOver: isMonthOver(month, months.currentMonth),
		accounts,
		previous,
		...computeStatementChange(accounts, previous?.accounts ?? [])
	};
}

// The month of every organization that was billed in it or in the month before, or that has a
// bridge that is not deleted, from its own first month on, or null where the platform has no
// statement for the month. Its lines follow the organizations' ids: the page's reader orders them.
export function computeMonthPage(
	source: StatementSource,
	month: Month,
	now: Date
): MonthPage | null {
	const months = computeStatementMonths(source, null, now);
	if (!hasStatementFor(month, months)) return null;
	const monthBefore = computePreviousMonth(month);
	const hasPrevious = hasStatementFor(monthBefore, months);
	const accounts = computeMonthAccounts(source, month);
	const previousAccounts = hasPrevious
		? computeMonthAccounts(source, monthBefore)
		: new Map<string, string[]>();
	const firstMonths = new Map(
		[...listInstantsByOrganization(source)].map(
			([organizationId, instants]): [string, Month | null] => [
				organizationId,
				computeFirstMonth(instants, months.currentMonth)
			]
		)
	);
	// A bridge that is not deleted has its statement, empty if nobody was billed: only a deleted
	// bridge that billed nobody leaves its organization out. A month before an organization's first
	// has no statement of it, so that no line leads to one that does not open.
	const organizationIds = [...new Set([...accounts.keys(), ...previousAccounts.keys()])].filter(
		(organizationId) =>
			hasStatementFor(month, {
				firstMonth: firstMonths.get(organizationId) ?? null,
				currentMonth: months.currentMonth
			})
	);
	return {
		month,
		isOver: isMonthOver(month, months.currentMonth),
		previousMonth: hasPrevious ? monthBefore : null,
		lines: organizationIds.sort().map((organizationId) => {
			const billed = accounts.get(organizationId) ?? [];
			const before = previousAccounts.get(organizationId) ?? [];
			const { joined, left } = computeStatementChange(billed, before);
			return {
				organizationId,
				billedInternalUsers: billed.length,
				previousBilledInternalUsers: before.length,
				joined: joined.length,
				left: left.length
			};
		})
	};
}
