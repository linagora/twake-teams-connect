import type { FastifyRequest } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { DirectoryState } from '../console/allowlist-people.js';
import { getCaller } from '../console/caller.js';
import type { ApiContext } from '../console/context.js';
import type { OrganizationStatementData, StatementRead } from '../console/statement-reads.js';
import type { LdapRestError } from '../directory/ldap-rest.js';
import { fetchStatementNames, type StatementNames } from './statement-names.js';

// An organization's statement as Twake Pro and the Twake dashboard read it: the month's billed
// internal users by their Matrix accounts, each with the name the directory gives for them when the
// statement is read, and no price.
export interface StatementView {
	readonly month: string;
	readonly isOver: boolean;
	readonly organization: { readonly id: string; readonly domain: string | null };
	readonly directory: DirectoryState;
	readonly billedInternalUsers: number;
	readonly previous: { readonly month: string; readonly billedInternalUsers: number } | null;
	readonly people: readonly {
		readonly matrixUserId: string;
		readonly displayName: string | null;
		readonly hasJoined: boolean;
	}[];
	readonly left: readonly { readonly matrixUserId: string; readonly displayName: string | null }[];
}

export type StatementViewRead = StatementRead<StatementView>;

function makeStatementView(
	statement: OrganizationStatementData,
	organization: StatementView['organization'],
	names: StatementNames
): StatementView {
	return {
		month: statement.month,
		isOver: statement.isOver,
		organization,
		directory: names.state,
		billedInternalUsers: statement.billedInternalUsers,
		previous: statement.previous,
		people: statement.people.map(({ matrixUserId, hasJoined }) => ({
			matrixUserId,
			displayName: names.findName(matrixUserId),
			hasJoined
		})),
		left: statement.left.map((matrixUserId) => ({
			matrixUserId,
			displayName: names.findName(matrixUserId)
		}))
	};
}

function makeFailureReporter(
	context: ApiContext,
	request: FastifyRequest
): (error: LdapRestError) => void {
	const { application } = getCaller(request);
	return (error) => {
		reportError(
			context.logger,
			error,
			{ requestId: request.id },
			`${application} statement directory failed`
		);
	};
}

// Reads the organization's statement of a month, and the names of its people in the directory. The
// domain is read once the month is known to have a statement, since it may ask the control plane.
export async function fetchOrganizationStatement(
	context: ApiContext,
	request: FastifyRequest,
	organizationId: string,
	month: string,
	findDomain: () => Promise<string | null>
): Promise<StatementViewRead> {
	const read = await context.platform.reads.readOrganizationStatement(organizationId, month);
	if (read.kind !== 'read') return read;
	const statement = read.value;
	// The directory and the control plane are read together, so that a slow one costs no more than its own wait.
	const [names, domain] = await Promise.all([
		fetchStatementNames(
			context.workplaceDirectory,
			organizationId,
			[...statement.people.map(({ matrixUserId }) => matrixUserId), ...statement.left],
			makeFailureReporter(context, request)
		),
		findDomain()
	]);
	return {
		kind: 'read',
		value: makeStatementView(statement, { id: organizationId, domain }, names)
	};
}
