import type { TraceApplication, TraceRole } from '../schema.js';
import type { TraceAuthor, TracePage, TraceRecord } from './store.js';

// An author as the Twake dashboard reads it: the address of the person, in lowercase and null for
// the command line, the application the change came through and the role it was made in. The
// application and the role are null for a record that is older than the trace keeping them.
export interface DashboardTraceAuthor {
	readonly address: string | null;
	readonly application: TraceApplication | null;
	readonly role: TraceRole | null;
}

export interface DashboardTraceRecord extends Omit<TraceRecord, 'author'> {
	readonly author: DashboardTraceAuthor;
}

export interface DashboardTracePage {
	readonly records: readonly DashboardTraceRecord[];
	readonly next: number | null;
}

// A page of the trace as the Twake dashboard reads it, with each record in full: its step and its
// reason, and whoever made it.
export function makeDashboardTracePage(page: TracePage): DashboardTracePage {
	return {
		records: page.records.map((record) => ({
			...record,
			author: makeDashboardAuthor(record.author)
		})),
		next: page.next
	};
}

function makeDashboardAuthor(author: TraceAuthor): DashboardTraceAuthor {
	return {
		address: author.kind === 'person' ? author.email.toLowerCase() : null,
		application: author.application,
		role: author.role
	};
}
