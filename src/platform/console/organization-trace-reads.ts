import type { DatabaseHandle } from '../../infra/db.js';
import {
	makeOrganizationTracePage,
	type OrganizationTracePage
} from '../trace/organization-page.js';
import {
	fetchOrganizationTracePeople,
	type OrganizationTracePeople
} from '../trace/organization-people.js';
import {
	isOrganizationTracePeopleQuery,
	parseOrganizationTraceQuery
} from '../trace/organization-query.js';
import { fetchTracePage } from '../trace/store.js';

// A page of an organization's trace as Twake Pro reads it, with its authors masked and no name told
// yet, or that the query asking for it is refused. A refusal says nothing of the query.
export type OrganizationTraceRead =
	{ readonly kind: 'page'; readonly page: OrganizationTracePage } | { readonly kind: 'invalid' };

export type OrganizationTracePeopleRead =
	| { readonly kind: 'people'; readonly people: OrganizationTracePeople }
	| { readonly kind: 'invalid' };

// What Twake Pro reads of an organization's trace, which no other reader of the platform does.
export interface OrganizationTraceReads {
	// The trace of one organization, newest first, as its admin may be told it: every author masked
	// by the platform here, whatever the filter, and none of the step and reason of a failure.
	// `query` is the request's, as it came, which the read checks.
	readOrganizationTrace(organizationId: string, query: unknown): Promise<OrganizationTraceRead>;
	// The people who acted in the organization, as the mask tells them. The list has no parameter,
	// and the read refuses the request's own.
	readOrganizationTracePeople(
		organizationId: string,
		query: unknown
	): Promise<OrganizationTracePeopleRead>;
}

export function makeOrganizationTraceReads(database: DatabaseHandle): OrganizationTraceReads {
	return {
		readOrganizationTrace: async (organizationId, query) => {
			const parsed = parseOrganizationTraceQuery(organizationId, query);
			if (parsed.kind === 'invalid') return { kind: 'invalid' };
			return {
				kind: 'page',
				page: makeOrganizationTracePage(await fetchTracePage(database, parsed.query))
			};
		},
		readOrganizationTracePeople: async (organizationId, query) => {
			if (!isOrganizationTracePeopleQuery(query)) return { kind: 'invalid' };
			return {
				kind: 'people',
				people: await fetchOrganizationTracePeople(database, organizationId)
			};
		}
	};
}
