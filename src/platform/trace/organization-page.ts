import type { TraceOutcome, TraceTarget, TraceTargetKind } from '../schema.js';
import { maskAuthor, type MaskedAuthor } from './mask.js';
import type { TracePage, TraceRecord } from './store.js';

// What an organization admin is told of a record's target: what it is and how it changed. The
// bridge is not one of them, since an organization has one.
export interface OrganizationTraceTarget {
	readonly kind: Exclude<TraceTargetKind, 'bridge'>;
	readonly id: string;
	readonly change: TraceTarget['change'];
}

// A record as Twake Pro reads it: its author masked, and none of what only a platform admin is
// told, which is the step and the reason of a failure and the organization, that the scope names.
export interface OrganizationTraceRecord {
	readonly id: number;
	readonly at: string;
	readonly author: MaskedAuthor;
	readonly action: string;
	readonly targets: readonly OrganizationTraceTarget[];
	readonly outcome: TraceOutcome;
}

export interface OrganizationTracePage {
	readonly records: readonly OrganizationTraceRecord[];
	readonly next: number | null;
}

// A page of the trace as an organization admin is told it. Each record is made again from the
// fields that may be told, so that a field added to the trace stays out until it is chosen here.
export function makeOrganizationTracePage(page: TracePage): OrganizationTracePage {
	return {
		records: page.records.map(makeOrganizationRecord),
		next: page.next
	};
}

function makeOrganizationRecord(record: TraceRecord): OrganizationTraceRecord {
	return {
		id: record.id,
		at: record.at,
		author: maskAuthor(record.author),
		action: record.action,
		targets: record.targets.flatMap(({ kind, id, change }): OrganizationTraceTarget[] =>
			kind === 'bridge' ? [] : [{ kind, id, change }]
		),
		outcome: record.outcome
	};
}
