import { and, desc, eq, lt } from 'drizzle-orm';

import type { DatabaseHandle } from '../../infra/db.js';
import { trace, type TraceAuthorKind, type TraceOutcome, type TraceTarget } from '../schema.js';

// The changes the trace records, named by what they change and how.
export const TRACE_ACTIONS = [
	'bridge.create',
	'bridge.delete',
	'tenants.set',
	'allowlist.set',
	'connection.ask',
	'connection.revoke',
	'connection.use'
] as const;
export type TraceAction = (typeof TRACE_ACTIONS)[number];

// Who made a change. The console, which signs a person in through Twake's single sign-on, records
// its changes with that person, by the SSO's subject and the address it gave.
export type TraceAuthor =
	| { readonly kind: 'command-line' }
	| { readonly kind: 'person'; readonly subject: string; readonly email: string };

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

// A record, as the admin API tells it. Its action is any name a build of the platform recorded.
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

// The records of an organization, or of every one, older than the cursor, up to the limit.
export interface TraceQuery {
	readonly organizationId: string | null;
	readonly before: number | null;
	readonly limit: number;
}

type TraceRow = typeof trace.$inferSelect;

// How a table keeps an author: its kind, and a person's subject and address.
export interface AuthorColumns {
	readonly authorKind: TraceAuthorKind;
	readonly authorSubject: string | null;
	readonly authorEmail: string | null;
}

export function makeAuthorColumns(author: TraceAuthor): AuthorColumns {
	return {
		authorKind: author.kind,
		authorSubject: author.kind === 'person' ? author.subject : null,
		authorEmail: author.kind === 'person' ? author.email : null
	};
}

// The tables' checks hold a person's subject and address, which the command line has none of.
export function readAuthor(columns: AuthorColumns): TraceAuthor {
	if (columns.authorKind === 'command-line') return { kind: 'command-line' };
	if (columns.authorSubject === null || columns.authorEmail === null) {
		throw new Error('A person who made a change has no subject or address');
	}
	return { kind: 'person', subject: columns.authorSubject, email: columns.authorEmail };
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
				query.before === null ? undefined : lt(trace.id, query.before)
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
