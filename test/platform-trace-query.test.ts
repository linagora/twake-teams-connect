import { describe, expect, it } from 'vitest';

import { parseDashboardTraceQuery } from '../src/platform/trace/dashboard-query.js';
import { parseOrganizationTraceQuery } from '../src/platform/trace/organization-query.js';
import { parseTraceQuery } from '../src/platform/trace/query.js';

// The cursor of a page of the trace is the id of a record, the `next` of the page before. The
// database numbers records in 64 bits and a number of JavaScript holds a whole number exactly up to
// 2^53 - 1: a cursor past that is none that the trace gave, and the platform refuses it on each of
// the pages that read the trace.
const READERS: readonly (readonly [
	string,
	(before: string) => { readonly kind: string; readonly query?: { readonly before: number | null } }
])[] = [
	['the admin API', (before) => parseTraceQuery({ before })],
	['the dashboard', (before) => parseDashboardTraceQuery({ before })],
	['an organization', (before) => parseOrganizationTraceQuery('acme', { before })]
];

describe('the cursor of a page of the trace', () => {
	describe.each(READERS)('read by %s', (_reader, read) => {
		it.each([
			['the first integer past what JavaScript holds exactly', '9007199254740992'],
			['the largest id of 64 bits', '9223372036854775807'],
			['the first number past the ids of 64 bits', '9223372036854775808'],
			['a number of twenty digits', '99999999999999999999'],
			['a number in exponent notation', '1e30'],
			['infinity', 'Infinity'],
			['a number with a fraction', '1.5'],
			['a negative number', '-1'],
			['zero', '0'],
			['no number', 'next']
		])('refuses %s', (_description, before) => {
			expect(read(before).kind).toBe('invalid');
		});

		it('keeps the largest integer that JavaScript holds exactly', () => {
			expect(read(String(Number.MAX_SAFE_INTEGER))).toMatchObject({
				kind: 'query',
				query: { before: Number.MAX_SAFE_INTEGER }
			});
		});
	});
});
