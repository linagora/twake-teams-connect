import type { DatabaseHandle } from '../../infra/db.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { fetchCopiedLinkPeriods } from '../bridges/link-periods.js';
import { listBridges } from '../bridges/store.js';
import {
	computeMonthPage,
	computeOrganizationStatement,
	computeStatementMonths,
	type StatementSource
} from '../organization-statements.js';
import type { ControlPlaneApi } from '../organizations/control-plane.js';
import { formatMonth, parseMonth } from '../statements.js';
import { readDeployments } from './deployments.js';

// The months that have a statement, written YYYY-MM: the first, null while nothing was ever made,
// and the current one.
export interface StatementMonthsRead {
	readonly firstMonth: string | null;
	readonly currentMonth: string;
}

// An organization's billed internal users of a month: who, and who joined, which the month before
// settles, with the month before's number. The directory's names are not here: they are read when
// the statement is.
export interface OrganizationStatementData {
	readonly month: string;
	readonly isOver: boolean;
	readonly billedInternalUsers: number;
	readonly previous: { readonly month: string; readonly billedInternalUsers: number } | null;
	// In the order of their Matrix accounts.
	readonly people: readonly { readonly matrixUserId: string; readonly hasJoined: boolean }[];
	readonly left: readonly string[];
}

// What the read of a month gives: a month that is no month, one that has no statement, or what it
// has.
export type StatementRead<T> =
	| { readonly kind: 'invalid' }
	| { readonly kind: 'not found' }
	| { readonly kind: 'read'; readonly value: T };

// An organization's line of the month's page: the domain the control plane deploys it for, null
// for one it does not deploy and for all while it does not answer.
export interface MonthLineData {
	readonly id: string;
	readonly domain: string | null;
	readonly billedInternalUsers: number;
	readonly previousBilledInternalUsers: number;
	readonly joined: number;
	readonly left: number;
}

export interface MonthStatementsData {
	readonly month: string;
	readonly isOver: boolean;
	// Null for the first month of the platform's statements.
	readonly previousMonth: string | null;
	readonly controlPlane: 'available' | 'unavailable';
	readonly organizations: readonly MonthLineData[];
}

// What a route reads of the statements: the same numbers as the admin API's, which
// `computeStatements` counts, joined per organization.
export interface StatementReads {
	// The months that have a statement for one organization, or for the platform with null.
	readStatementMonths(organizationId: string | null): Promise<StatementMonthsRead>;
	readOrganizationStatement(
		organizationId: string,
		month: string
	): Promise<StatementRead<OrganizationStatementData>>;
	// Every organization's line of the month: those billed in it or in the month before, and those
	// with a bridge that is not deleted, from the organization's own first month.
	readMonthStatements(month: string): Promise<StatementRead<MonthStatementsData>>;
	// The domain the control plane deploys the organization for: null for one it does not deploy,
	// and while it does not answer.
	readDeploymentDomain(organizationId: string): Promise<string | null>;
}

export interface StatementReadsDeps {
	readonly bridges: BridgeRunnerDeps;
	readonly controlPlane: ControlPlaneApi;
}

// The bridges, the deleted ones too, and the periods copied from their databases: those of one
// organization, or of all of them with null.
async function fetchSource(
	database: DatabaseHandle,
	organizationId: string | null
): Promise<StatementSource> {
	const bridges = (await listBridges(database))
		.filter((bridge) => organizationId === null || bridge.organizationId === organizationId)
		.map(({ id, organizationId: owner, state, createdAt }) => ({
			id,
			organizationId: owner,
			deleted: state === 'deleted',
			createdAt
		}));
	const periods =
		organizationId === null
			? await fetchCopiedLinkPeriods(database)
			: (await Promise.all(bridges.map(({ id }) => fetchCopiedLinkPeriods(database, id)))).flat();
	return { bridges, periods };
}

function compareText(one: string, other: string): number {
	if (one === other) return 0;
	return one < other ? -1 : 1;
}

// By domain, then by id, in the order of their characters, the organizations without a domain
// last.
function compareLines(one: MonthLineData, other: MonthLineData): number {
	if (one.domain === null || other.domain === null) {
		if (one.domain !== null) return -1;
		if (other.domain !== null) return 1;
		return compareText(one.id, other.id);
	}
	return compareText(one.domain, other.domain) || compareText(one.id, other.id);
}

export function makeStatementReads(deps: StatementReadsDeps): StatementReads {
	const { database, logger } = deps.bridges;
	return {
		readStatementMonths: async (organizationId) => {
			const source = await fetchSource(database, organizationId);
			const { firstMonth, currentMonth } = computeStatementMonths(
				source,
				organizationId,
				new Date()
			);
			return {
				firstMonth: firstMonth === null ? null : formatMonth(firstMonth),
				currentMonth: formatMonth(currentMonth)
			};
		},
		readOrganizationStatement: async (organizationId, text) => {
			const month = parseMonth(text);
			if (month === null) return { kind: 'invalid' };
			const source = await fetchSource(database, organizationId);
			const statement = computeOrganizationStatement(source, organizationId, month, new Date());
			if (statement === null) return { kind: 'not found' };
			const joined = new Set(statement.joined);
			return {
				kind: 'read',
				value: {
					month: formatMonth(statement.month),
					isOver: statement.isOver,
					billedInternalUsers: statement.accounts.length,
					previous:
						statement.previous === null
							? null
							: {
									month: formatMonth(statement.previous.month),
									billedInternalUsers: statement.previous.accounts.length
								},
					people: statement.accounts.map((matrixUserId) => ({
						matrixUserId,
						hasJoined: joined.has(matrixUserId)
					})),
					left: statement.left
				}
			};
		},
		readMonthStatements: async (text) => {
			const month = parseMonth(text);
			if (month === null) return { kind: 'invalid' };
			const page = computeMonthPage(await fetchSource(database, null), month, new Date());
			if (page === null) return { kind: 'not found' };
			const deployments = await readDeployments(deps.controlPlane, logger);
			const domains = new Map(
				(deployments ?? []).map(({ organization, domain }) => [organization, domain])
			);
			return {
				kind: 'read',
				value: {
					month: formatMonth(page.month),
					isOver: page.isOver,
					previousMonth: page.previousMonth === null ? null : formatMonth(page.previousMonth),
					controlPlane: deployments === null ? 'unavailable' : 'available',
					organizations: page.lines
						.map((line): MonthLineData => ({
							id: line.organizationId,
							domain: domains.get(line.organizationId) ?? null,
							billedInternalUsers: line.billedInternalUsers,
							previousBilledInternalUsers: line.previousBilledInternalUsers,
							joined: line.joined,
							left: line.left
						}))
						.sort(compareLines)
				}
			};
		},
		readDeploymentDomain: async (organizationId) => {
			const deployments = await readDeployments(deps.controlPlane, logger);
			return (
				deployments?.find(({ organization }) => organization === organizationId)?.domain ?? null
			);
		}
	};
}
