import type { FastifyRequest } from 'fastify';

import type { TraceAuthor } from '../trace/store.js';
import { getCaller } from './caller.js';
import { getOrganizationScope } from './organization-scope.js';

// The author the trace names for a change that a request makes, who is the person that the caller
// stands for in the application the call came through, and the role the organization's scope let
// them in with: it is taken from the scope, which decided it, and never worked out again. The
// console's person has the SSO's subject; Twake Pro and the Twake dashboard name theirs by an
// address, which a change must carry: the application's hook refuses a call that changes without
// one before any route runs, and a change that reaches here without one is a fault, which throws.
export function makeAuthor(request: FastifyRequest): TraceAuthor {
	const caller = getCaller(request);
	const { role } = getOrganizationScope(request);
	if (caller.application === 'console') {
		return {
			kind: 'person',
			application: 'console',
			role,
			subject: caller.subject,
			email: caller.address
		};
	}
	if (caller.address === null) throw new Error('A change names nobody as its author');
	return {
		kind: 'person',
		application: caller.application,
		role,
		subject: null,
		email: caller.address
	};
}
