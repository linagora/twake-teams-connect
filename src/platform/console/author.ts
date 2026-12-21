import type { TraceAuthor } from '../trace/store.js';
import type { Caller } from './caller.js';

// The author the trace names for a change that a caller made: for a person signed in to the console,
// the SSO's subject and the address it gave. The trace names no author for another application's
// person yet, so that a change made through one stops here and is recorded as nobody else's.
export function makeAuthor(caller: Caller): TraceAuthor {
	if (caller.application !== 'console') {
		throw new Error('The trace names no author for this caller');
	}
	return { kind: 'person', subject: caller.subject, email: caller.address };
}
