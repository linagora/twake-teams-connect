import { z } from 'zod';

import { toChangeIssue, type ChangeIssue } from '../bridges/tenants-and-allowlist.js';
import { organizationId } from '../config.js';
import type { TraceQuery } from './store.js';

const TRACE_PAGE_SIZE = 50;
const TRACE_MAX_PAGE_SIZE = 200;

// The two parameters of every page of the trace: the records older than `before`, which is the
// `next` of the page before, and how many it holds.
export const tracePageShape = {
	before: z.coerce.number().int().min(1).optional(),
	limit: z.coerce.number().int().min(1).max(TRACE_MAX_PAGE_SIZE).default(TRACE_PAGE_SIZE)
};

// A page of the trace: for an organization or every one, and the records older than `before`. A
// parameter the API does not know is refused, so that a mistyped `organization` does not answer
// with every organization's records.
const traceQuerySchema = z.strictObject({
	organization: organizationId.optional(),
	...tracePageShape
});

export type TraceQueryParsing =
	| { readonly kind: 'query'; readonly query: TraceQuery }
	| { readonly kind: 'invalid'; readonly issues: readonly ChangeIssue[] };

// The page a request asks for, which the admin API and the console both read the trace by.
export function parseTraceQuery(raw: unknown): TraceQueryParsing {
	const parsed = traceQuerySchema.safeParse(raw);
	if (!parsed.success) return { kind: 'invalid', issues: parsed.error.issues.map(toChangeIssue) };
	return {
		kind: 'query',
		query: {
			organizationId: parsed.data.organization ?? null,
			before: parsed.data.before ?? null,
			limit: parsed.data.limit,
			filters: null
		}
	};
}
