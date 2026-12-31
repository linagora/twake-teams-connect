import { createHash } from 'node:crypto';

import type { NewTraceRecord, TraceAuthor } from './store.js';

// A person who asks again and again for what is refused costs the trace a record for each call, and
// the trace is kept: a refusal that the same person met lately, of the same kind of change, with the
// same outcome, is not recorded again until this time has passed.
export const REPEATED_REFUSAL_WINDOW_MS = 10 * 60 * 1000;

// The refusals held at once, by a digest. Past it the oldest are forgotten, so that the memory costs
// a bounded amount whatever the people ask: the trace still has each of them, which the window only
// spares from repeating.
export const MOST_REMEMBERED_REFUSALS = 1_000;

// The right to record a refusal, given to the first of those that come together. A record that
// could not be written gives it back, so that the next of the same refusal is recorded.
export interface RefusalClaim {
	release(): void;
}

export interface RepeatedRefusals {
	// Null when the same person met the same refusal within the window, and the trace holds it.
	claim(author: TraceAuthor, record: NewTraceRecord): RefusalClaim | null;
}

const NOT_REMEMBERED: RefusalClaim = { release: () => undefined };

// A change that was made stays recorded, whatever its outcome says of what came after: a target that
// a change added, changed or removed makes the record the change's. A refusal changed nothing.
function isRefusal(record: NewTraceRecord): boolean {
	return record.outcome !== 'done' && record.targets.every(({ change }) => change === null);
}

export function makeRepeatedRefusals(now: () => number = Date.now): RepeatedRefusals {
	// The digests with the time they are forgotten at. Each is held for the same time, so that the
	// map's order is the order they end in.
	const remembered = new Map<string, number>();

	const forgetEnded = (at: number): void => {
		for (const [oldest, until] of remembered) {
			if (until > at) break;
			remembered.delete(oldest);
		}
	};
	const forgetOldestPastTheMost = (): void => {
		for (const oldest of remembered.keys()) {
			if (remembered.size <= MOST_REMEMBERED_REFUSALS) break;
			remembered.delete(oldest);
		}
	};

	return {
		// Only a person's refusals are held: the command line holds the admin token, whose holder runs
		// the platform, and its records stay as they are.
		claim: (author, record) => {
			if (author.kind !== 'person' || !isRefusal(record)) return NOT_REMEMBERED;
			const at = now();
			forgetEnded(at);
			const key = makeKey(author, record);
			if (remembered.has(key)) return null;
			remembered.set(key, at + REPEATED_REFUSAL_WINDOW_MS);
			forgetOldestPastTheMost();
			return {
				release: () => {
					remembered.delete(key);
				}
			};
		}
	};
}

// What makes two refusals one: the person, as the trace tells them apart, the kind of change, the
// organization, the outcome with its step and reason, and the kinds of what it touched. The ids of
// the targets are left out: a person chooses them, a tenant's or a connection's, and a refusal for a
// new one each time would be a new record each time.
function makeKey(
	author: TraceAuthor & { readonly kind: 'person' },
	record: NewTraceRecord
): string {
	return createHash('sha256')
		.update(
			JSON.stringify([
				author.application,
				author.role,
				author.subject,
				author.email.toLowerCase(),
				record.action,
				record.organizationId,
				[...new Set(record.targets.map(({ kind }) => kind))].sort(),
				record.outcome,
				record.step ?? null,
				record.reason ?? null
			])
		)
		.digest('base64url');
}
