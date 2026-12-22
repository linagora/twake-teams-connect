import { eq, inArray, isNotNull, sql, type SQL } from 'drizzle-orm';

import { trace, type TraceApplication } from '../schema.js';
import type { TraceAuthor } from './store.js';

// What an organization admin is told of who made a change of their organization, decided here and
// nowhere else. A person is told by their address when they made it as an organization admin, through
// the console or Twake Pro. Anyone else is told as LINAGORA and nothing more: a platform admin,
// the command line, a record that does not say how its person acted, and a combination of application
// and role that no interface lets in. The rule fails closed, so that a record is a person's only
// when it says so.
//
// The rule is written twice, as a test of an author and as a condition of the trace's rows, from the
// same list below: a filter that kept the records the answer tells otherwise would let someone
// guess who made what. Each form is checked by the compiler against the words of the trace's own
// types, and the black-box suite writes an author of each combination the table allows.
const ORGANIZATION_ADMIN_APPLICATIONS: readonly TraceApplication[] = ['console', 'twake-pro'];

export type MaskedAuthor =
	{ readonly kind: 'linagora' } | { readonly kind: 'person'; readonly address: string };

export function maskAuthor(author: TraceAuthor): MaskedAuthor {
	if (
		author.kind === 'person' &&
		author.role === 'organization-admin' &&
		ORGANIZATION_ADMIN_APPLICATIONS.some((application) => application === author.application)
	) {
		return { kind: 'person', address: author.email.toLowerCase() };
	}
	return { kind: 'linagora' };
}

// The rows whose author `maskAuthor` tells as a person.
export function makeToldAsPersonCondition(): SQL {
	return sql`(${eq(trace.authorKind, 'person')} and ${eq(trace.authorRole, 'organization-admin')} and ${inArray(trace.authorApplication, ORGANIZATION_ADMIN_APPLICATIONS)} and ${isNotNull(trace.authorEmail)})`;
}

// The other rows, those that it tells as LINAGORA. A record whose columns hold no application or no
// role makes the rule unknown and not false, which `is not true` takes for LINAGORA's.
export function makeToldAsLinagoraCondition(): SQL {
	return sql`${makeToldAsPersonCondition()} is not true`;
}
