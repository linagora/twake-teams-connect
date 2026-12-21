import type { TraceAuthor, TracePage, TraceRecord } from './store.js';

// An author as the admin API and the console have always told it: the command line, or a person by
// the SSO's subject and the address it gave. A person that Twake Pro or the Twake dashboard named
// has no subject. Neither tells the application or the role, which the applications' own reads do.
export type AdminTraceAuthor =
	| { readonly kind: 'command-line' }
	| { readonly kind: 'person'; readonly subject: string | null; readonly email: string };

export interface AdminTraceRecord extends Omit<TraceRecord, 'author'> {
	readonly author: AdminTraceAuthor;
}

export interface AdminTracePage {
	readonly records: readonly AdminTraceRecord[];
	readonly next: number | null;
}

// A page of the trace as the admin API and the console tell it, so that what they answer stays as
// it was whoever made the change.
export function makeAdminTracePage(page: TracePage): AdminTracePage {
	return {
		records: page.records.map((record) => ({ ...record, author: makeAdminAuthor(record.author) })),
		next: page.next
	};
}

function makeAdminAuthor(author: TraceAuthor): AdminTraceAuthor {
	return author.kind === 'command-line'
		? { kind: 'command-line' }
		: { kind: 'person', subject: author.subject, email: author.email };
}
