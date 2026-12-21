import { z } from 'zod';

import { organizationId } from '../config.js';
import {
	COMMAND_LINE_PERSON,
	traceActionSchema,
	traceAddressSchema,
	traceInstantSchema,
	traceOutcomeSchema
} from './filters.js';
import { tracePageShape } from './query.js';
import type { TracePersonFilter, TraceQuery } from './store.js';

// A page of the trace as the Twake dashboard asks for it: each filter alone or with the others, and
// the cursor and the size of the page. A parameter that is not one of these, and a value that is
// none of the words of its parameter, are refused, so that a mistyped filter does not answer with
// records that it was meant to leave out.
const dashboardTraceQuerySchema = z.strictObject({
	organization: organizationId.optional(),
	person: z.union([z.literal(COMMAND_LINE_PERSON), traceAddressSchema]).optional(),
	action: traceActionSchema.optional(),
	outcome: traceOutcomeSchema.optional(),
	from: traceInstantSchema.optional(),
	to: traceInstantSchema.optional(),
	...tracePageShape
});

export type DashboardTraceQueryParsing =
	{ readonly kind: 'query'; readonly query: TraceQuery } | { readonly kind: 'invalid' };

export function parseDashboardTraceQuery(raw: unknown): DashboardTraceQueryParsing {
	const parsed = dashboardTraceQuerySchema.safeParse(raw);
	if (!parsed.success) return { kind: 'invalid' };
	const { data } = parsed;
	return {
		kind: 'query',
		query: {
			organizationId: data.organization ?? null,
			before: data.before ?? null,
			limit: data.limit,
			filters: {
				person: data.person === undefined ? null : makePersonFilter(data.person),
				action: data.action ?? null,
				outcome: data.outcome ?? null,
				from: data.from ?? null,
				to: data.to ?? null
			}
		}
	};
}

// The list of the people who acted has no parameter.
const dashboardTracePeopleQuerySchema = z.strictObject({});

export function isDashboardTracePeopleQuery(raw: unknown): boolean {
	return dashboardTracePeopleQuerySchema.safeParse(raw).success;
}

function makePersonFilter(person: string): TracePersonFilter {
	return person === COMMAND_LINE_PERSON
		? { kind: 'command-line' }
		: { kind: 'address', address: person };
}
