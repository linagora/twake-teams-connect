import type { DatabaseHandle } from '../../infra/db.js';
import { makeDashboardTracePage, type DashboardTracePage } from '../trace/dashboard-page.js';
import { parseDashboardTraceQuery } from '../trace/dashboard-query.js';
import { fetchTracePage } from '../trace/store.js';

// A page of the trace as the Twake dashboard reads it, or that the query asking for it is refused.
// A refusal says nothing of the query: the dashboard's screens offer the filters' words themselves.
export type DashboardTraceRead =
	{ readonly kind: 'page'; readonly page: DashboardTracePage } | { readonly kind: 'invalid' };

// What the Twake dashboard reads of the trace, which no other reader of the platform does.
export interface TraceReads {
	// The trace of every organization, newest first. `query` is the request's, as it came, which the
	// read checks.
	readDashboardTrace(query: unknown): Promise<DashboardTraceRead>;
}

export function makeTraceReads(database: DatabaseHandle): TraceReads {
	return {
		readDashboardTrace: async (query) => {
			const parsed = parseDashboardTraceQuery(query);
			if (parsed.kind === 'invalid') return { kind: 'invalid' };
			return {
				kind: 'page',
				page: makeDashboardTracePage(await fetchTracePage(database, parsed.query))
			};
		}
	};
}
