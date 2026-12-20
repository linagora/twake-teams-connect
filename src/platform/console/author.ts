import type { TraceAuthor } from '../trace/store.js';
import type { ConsolePerson } from './identity.js';

// The author the trace names for a change that a signed-in person made: the SSO's subject and the
// address it gave.
export function makeAuthor(person: ConsolePerson): TraceAuthor {
	return { kind: 'person', subject: person.subject, email: person.email };
}
