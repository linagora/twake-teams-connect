import { z } from 'zod';

import {
	LINAGORA_PERSON,
	traceActionSchema,
	traceAddressSchema,
	traceInstantSchema
} from './filters.js';
import { tracePageShape } from './query.js';
import type { TracePersonFilter, TraceQuery } from './store.js';

// A page of an organization's trace as Twake Pro asks for it: the Twake dashboard's filters, without
// the organization, which the scope names, and without the outcome, which Twake Pro does not offer.
// The person is LINAGORA or an address. A parameter that is not one of these, and a value that is
// none of the words of its parameter, are refused, so that a mistyped filter does not answer with
// records that it was meant to leave out.
const organizationTraceQuerySchema = z.strictObject({
	person: z.union([z.literal(LINAGORA_PERSON), traceAddressSchema]).optional(),
	action: traceActionSchema.optional(),
	from: traceInstantSchema.optional(),
	to: traceInstantSchema.optional(),
	...tracePageShape
});

export type OrganizationTraceQueryParsing =
	{ readonly kind: 'query'; readonly query: TraceQuery } | { readonly kind: 'invalid' };

// The page asked for is of the organization of the scope, which no parameter of the request can
// change.
export function parseOrganizationTraceQuery(
	organizationId: string,
	raw: unknown
): OrganizationTraceQueryParsing {
	const parsed = organizationTraceQuerySchema.safeParse(raw);
	if (!parsed.success) return { kind: 'invalid' };
	const { data } = parsed;
	return {
		kind: 'query',
		query: {
			organizationId,
			before: data.before ?? null,
			limit: data.limit,
			filters: {
				person: data.person === undefined ? null : makePersonFilter(data.person),
				action: data.action ?? null,
				outcome: null,
				from: data.from ?? null,
				to: data.to ?? null
			}
		}
	};
}

// The list of the people who acted has no parameter.
const organizationTracePeopleQuerySchema = z.strictObject({});

export function isOrganizationTracePeopleQuery(raw: unknown): boolean {
	return organizationTracePeopleQuerySchema.safeParse(raw).success;
}

function makePersonFilter(person: string): TracePersonFilter {
	return person === LINAGORA_PERSON
		? { kind: 'told-as-linagora' }
		: { kind: 'told-as-person', address: person };
}
