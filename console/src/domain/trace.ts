// Who made a change: the command line, which holds the platform's admin token, or a person, by the
// subject and the address that Twake's single sign-on gave when the console signed them in, or by
// the address alone when Twake Pro or the Twake dashboard named them, who have no subject.
export type TraceAuthor =
	| { readonly kind: 'command-line' }
	| { readonly kind: 'person'; readonly subject: string | null; readonly email: string };

// What a change touched, by id alone, and what it did to it, if it did.
export interface TraceTarget {
	// The platform's word for what the id names, which a later platform may add to.
	readonly kind: string;
	readonly id: string;
	readonly change: string | null;
}

// One change of the platform, as its trace records it, in the platform's own words.
export interface TraceRecord {
	readonly id: number;
	// When the change ended, as an ISO 8601 date and time.
	readonly at: string;
	readonly author: TraceAuthor;
	readonly organizationId: string | null;
	readonly action: string;
	readonly targets: readonly TraceTarget[];
	readonly outcome: string;
	// For a change that failed: the step it stopped at, and why, in the platform's words.
	readonly step: string | null;
	readonly reason: string | null;
}

// A page of the trace, newest first, and the cursor of the older page, or null at the oldest.
export interface TracePage {
	readonly records: readonly TraceRecord[];
	readonly next: number | null;
}

// The page the console asks for: an organization's records or every one's, older than the cursor.
export interface TraceQuery {
	readonly organizationId: string | null;
	readonly before: number | null;
	readonly limit: number;
}

// How many records a page of the console holds, which its person asks for more of.
export const TRACE_PAGE_SIZE = 25;

// The changes the console words itself, which the platform names in its own.
export const TRACE_ACTIONS = [
	'bridge.create',
	'bridge.delete',
	'tenants.set',
	'allowlist.set',
	'agreement.accept',
	'connection.ask',
	'connection.revoke',
	'connection.use',
	'tenant.setup'
] as const;
export type TraceAction = (typeof TRACE_ACTIONS)[number];

// How a change ended, in the words the platform answers it with.
export const TRACE_OUTCOMES = [
	'done',
	'invalid',
	'not found',
	'agreement required',
	'not running',
	'exists',
	'failed'
] as const;
export type TraceOutcome = (typeof TRACE_OUTCOMES)[number];

export const TRACE_TARGET_KINDS = ['bridge', 'tenant', 'matrix-user'] as const;
export type TraceTargetKind = (typeof TRACE_TARGET_KINDS)[number];

export const TRACE_TARGET_CHANGES = ['added', 'changed', 'removed'] as const;
export type TraceTargetChange = (typeof TRACE_TARGET_CHANGES)[number];

// The name among those the console knows that a word of the platform is, or null for a word of a
// later platform.
function findKnown<Known extends string>(known: readonly Known[], word: string): Known | null {
	return known.find((candidate) => candidate === word) ?? null;
}

export function findTraceAction(record: TraceRecord): TraceAction | null {
	return findKnown(TRACE_ACTIONS, record.action);
}

export function findTraceOutcome(record: TraceRecord): TraceOutcome | null {
	return findKnown(TRACE_OUTCOMES, record.outcome);
}

export function findTraceTargetKind(target: TraceTarget): TraceTargetKind | null {
	return findKnown(TRACE_TARGET_KINDS, target.kind);
}

export function findTraceTargetChange(target: TraceTarget): TraceTargetChange | null {
	return target.change === null ? null : findKnown(TRACE_TARGET_CHANGES, target.change);
}
