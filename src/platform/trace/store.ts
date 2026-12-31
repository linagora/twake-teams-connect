import { and, desc, eq, gte, lt, sql, type SQL } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import {
	trace,
	type TraceApplication,
	type TraceAuthorKind,
	type TraceOutcome,
	type TraceRole,
	type TraceTarget
} from '../schema.js';
import { makeToldAsLinagoraCondition, makeToldAsPersonCondition } from './mask.js';

// The changes the trace records, named by what they change and how.
export const TRACE_ACTIONS = [
	'bridge.create',
	'bridge.delete',
	'tenants.set',
	'allowlist.set',
	'language.set',
	'file-urls.set',
	'homeserver-url.set',
	'agreement.accept',
	'connection.ask',
	'connection.revoke',
	'connection.use',
	'tenant.setup'
] as const;
export type TraceAction = (typeof TRACE_ACTIONS)[number];

export interface CommandLineAuthor {
	readonly kind: 'command-line';
	readonly application: 'command-line' | null;
	readonly role: null;
}

export interface ConsoleAuthor {
	readonly kind: 'person';
	readonly application: 'console';
	readonly role: TraceRole;
	readonly subject: string;
	readonly email: string;
}

export interface ApplicationAuthor {
	readonly kind: 'person';
	readonly application: 'dashboard' | 'twake-pro';
	readonly role: TraceRole;
	readonly subject: null;
	readonly email: string;
}

export interface EarlierPersonAuthor {
	readonly kind: 'person';
	readonly application: null;
	readonly role: null;
	readonly subject: string;
	readonly email: string;
}

// Who made a change, the application it came through and the role the call was let in with. The
// console, which signs a person in through Twake's single sign-on, has the SSO's subject and the
// address it gave; Twake Pro and the Twake dashboard name their person by an address and have no
// subject. Records written before the platform kept the application and the role tell neither: the
// command line then, and a person, who has a subject.
export type TraceAuthor =
	CommandLineAuthor | ConsoleAuthor | ApplicationAuthor | EarlierPersonAuthor;

// A record before it is written, which the database gives its id and its time. Its targets are ids
// alone: nothing a person typed, no message, no token, no URL.
export interface NewTraceRecord {
	readonly action: TraceAction;
	readonly organizationId: string | null;
	readonly targets: readonly TraceTarget[];
	readonly outcome: TraceOutcome;
	// For a failure: the step it stopped at, and why, as the admin API answers them.
	readonly step?: string;
	readonly reason?: string;
}

// A record, as the trace keeps it. Its action is any name a build of the platform recorded.
export interface TraceRecord {
	readonly id: number;
	readonly at: string;
	readonly author: TraceAuthor;
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly TraceTarget[];
	readonly outcome: TraceOutcome;
	readonly step: string | null;
	readonly reason: string | null;
}

// A page of the trace, newest first, and the cursor of the next, older one, or null at the end.
export interface TracePage {
	readonly records: readonly TraceRecord[];
	readonly next: number | null;
}

// Whose records a filter keeps: the command line's, or a person's by their address, whatever the
// capitals of the address in the trace and in the filter. An organization admin's trace has two of
// its own, which keep the records as the mask tells their author (mask.ts): those told as LINAGORA,
// and those told as the person of the address.
export type TracePersonFilter =
	| { readonly kind: 'command-line' }
	| { readonly kind: 'address'; readonly address: string }
	| { readonly kind: 'told-as-linagora' }
	| { readonly kind: 'told-as-person'; readonly address: string };

// What narrows a page of the trace beside its organization. A part that is null keeps every record,
// and the parts together keep the records that every one of them keeps.
export interface TraceFilters {
	readonly person: TracePersonFilter | null;
	readonly action: TraceAction | null;
	readonly outcome: TraceOutcome | null;
	// A period of the records' time: its start is in it and its end is not.
	readonly from: Date | null;
	readonly to: Date | null;
}

// The records of an organization, or of every one, older than the cursor, up to the limit. The
// admin API and the console narrow a page by its organization alone, and give no filters.
export interface TraceQuery {
	readonly organizationId: string | null;
	readonly before: number | null;
	readonly limit: number;
	readonly filters: TraceFilters | null;
}

type TraceRow = typeof trace.$inferSelect;

// How a table keeps an author: its kind, the application and the role, and a person's subject and
// address.
export interface AuthorColumns {
	readonly authorKind: TraceAuthorKind;
	readonly authorApplication: TraceApplication | null;
	readonly authorRole: TraceRole | null;
	readonly authorSubject: string | null;
	readonly authorEmail: string | null;
}

export function makeAuthorColumns(author: TraceAuthor): AuthorColumns {
	return {
		authorKind: author.kind,
		authorApplication: author.application,
		authorRole: author.role,
		authorSubject: author.kind === 'person' ? author.subject : null,
		authorEmail: author.kind === 'person' ? author.email : null
	};
}

// The tables' checks (`makeAuthorChecks`, schema.ts) refuse any other combination of columns, so
// that the failure here is a table that someone wrote past them.
export function readAuthor(columns: AuthorColumns): TraceAuthor {
	const {
		authorKind: kind,
		authorApplication: application,
		authorRole: role,
		authorSubject: subject,
		authorEmail: email
	} = columns;
	if (kind === 'command-line') {
		if (role === null && (application === null || application === 'command-line')) {
			return { kind, application, role };
		}
	} else if (email !== null) {
		if (application === null && role === null && subject !== null) {
			return { kind, application, role, subject, email };
		}
		if (application === 'console' && role !== null && subject !== null) {
			return { kind, application, role, subject, email };
		}
		if ((application === 'dashboard' || application === 'twake-pro') && role !== null) {
			if (subject === null) return { kind, application, role, subject, email };
		}
	}
	throw new Error('The author of a change is not one that the trace records');
}

export async function saveTraceRecord(
	database: DatabaseHandle,
	author: TraceAuthor,
	record: NewTraceRecord
): Promise<void> {
	await database.db.insert(trace).values({
		...makeAuthorColumns(author),
		organizationId: record.organizationId,
		action: record.action,
		targets: record.targets,
		outcome: record.outcome,
		step: record.step ?? null,
		reason: record.reason ?? null
	});
}

// Reads one record more than the page holds, to know whether an older one is left.
export async function fetchTracePage(
	database: DatabaseHandle,
	query: TraceQuery
): Promise<TracePage> {
	const rows = await database.db
		.select()
		.from(trace)
		.where(
			and(
				query.organizationId === null ? undefined : eq(trace.organizationId, query.organizationId),
				query.before === null ? undefined : lt(trace.id, query.before),
				...(query.filters === null ? [] : makeFilterConditions(query.filters))
			)
		)
		.orderBy(desc(trace.id))
		.limit(query.limit + 1);
	const page = rows.slice(0, query.limit);
	return {
		records: page.map(toTraceRecord),
		next: rows.length > page.length ? (page.at(-1)?.id ?? null) : null
	};
}

function makeFilterConditions(filters: TraceFilters): (SQL | undefined)[] {
	return [
		filters.person === null ? undefined : makePersonCondition(filters.person),
		filters.action === null ? undefined : eq(trace.action, filters.action),
		filters.outcome === null ? undefined : eq(trace.outcome, filters.outcome),
		filters.from === null ? undefined : gte(trace.at, filters.from),
		filters.to === null ? undefined : lt(trace.at, filters.to)
	];
}

// The address is compared as the index `trace_by_person` (schema.ts) is made, by `lower(author_email)`:
// another way to write it would read the whole trace.
function makePersonCondition(person: TracePersonFilter): SQL {
	switch (person.kind) {
		case 'command-line':
			return eq(trace.authorKind, 'command-line');
		case 'address':
			return sql`lower(${trace.authorEmail}) = lower(${person.address})`;
		case 'told-as-linagora':
			return makeToldAsLinagoraCondition();
		case 'told-as-person':
			return sql`${makeToldAsPersonCondition()} and lower(${trace.authorEmail}) = lower(${person.address})`;
	}
}

function toTraceRecord(row: TraceRow): TraceRecord {
	return {
		id: row.id,
		at: new Date(row.at).toISOString(),
		author: readAuthor(row),
		organizationId: row.organizationId,
		action: row.action,
		targets: row.targets,
		outcome: row.outcome,
		step: row.step,
		reason: row.reason
	};
}
