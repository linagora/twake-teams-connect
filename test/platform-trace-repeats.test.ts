import { describe, expect, it } from 'vitest';

import {
	makeRepeatedRefusals,
	MOST_REMEMBERED_REFUSALS,
	REPEATED_REFUSAL_WINDOW_MS,
	type RepeatedRefusals
} from '../src/platform/trace/repeats.js';
import type { NewTraceRecord, TraceAuthor } from '../src/platform/trace/store.js';

// Which refusals of a person the trace records again, and which it records once in a while. The
// refusals are told apart by what a record says of them, whoever makes them: no Docker, and a clock
// that the test moves.

const OLGA: TraceAuthor = {
	kind: 'person',
	application: 'console',
	role: 'organization-admin',
	subject: 'subject-of-olga',
	email: 'olga.owner@example.test'
};
const ADAM: TraceAuthor = {
	kind: 'person',
	application: 'twake-pro',
	role: 'organization-admin',
	subject: null,
	email: 'adam.admin@example.test'
};
const COMMAND_LINE: TraceAuthor = { kind: 'command-line', application: 'command-line', role: null };

const REFUSAL: NewTraceRecord = {
	action: 'allowlist.set',
	organizationId: 'acme',
	targets: [{ kind: 'bridge', id: 'aaaaaaaaaaaa', change: null }],
	outcome: 'invalid'
};

function makeScene(): { refusals: RepeatedRefusals; advance: (ms: number) => void } {
	let now = Date.UTC(2026, 11, 31, 10);
	return {
		refusals: makeRepeatedRefusals(() => now),
		advance: (ms) => {
			now += ms;
		}
	};
}

describe('the refusals of a person that the trace records once in a while', () => {
	it('records a refusal the first time, and not again within the window, for the same person and the same thing', () => {
		const { refusals, advance } = makeScene();

		expect(refusals.claim(OLGA, REFUSAL)).not.toBeNull();
		advance(REPEATED_REFUSAL_WINDOW_MS - 1);
		expect(refusals.claim(OLGA, REFUSAL)).toBeNull();
		expect(refusals.claim(OLGA, { ...REFUSAL })).toBeNull();
	});

	it('records it again once the window has passed, and then holds the next ones off for a window', () => {
		const { refusals, advance } = makeScene();
		refusals.claim(OLGA, REFUSAL);

		advance(REPEATED_REFUSAL_WINDOW_MS);
		expect(refusals.claim(OLGA, REFUSAL)).not.toBeNull();
		advance(REPEATED_REFUSAL_WINDOW_MS - 1);
		expect(refusals.claim(OLGA, REFUSAL)).toBeNull();
	});

	it.each([
		['another person', ADAM, REFUSAL],
		['another address', { ...OLGA, email: 'olga.other@example.test' }, REFUSAL],
		['another subject', { ...OLGA, subject: 'another-subject' }, REFUSAL],
		['another application or role', { ...OLGA, role: 'platform-admin' as const }, REFUSAL],
		['another action', OLGA, { ...REFUSAL, action: 'tenants.set' as const }],
		['another organization', OLGA, { ...REFUSAL, organizationId: 'globex' }],
		['no organization', OLGA, { ...REFUSAL, organizationId: null }],
		[
			'another kind of target',
			OLGA,
			{
				...REFUSAL,
				targets: [...REFUSAL.targets, { kind: 'tenant', id: 'tttttttt', change: null }]
			}
		],
		['no target', OLGA, { ...REFUSAL, targets: [] }],
		['another outcome', OLGA, { ...REFUSAL, outcome: 'not found' as const }],
		['another step', OLGA, { ...REFUSAL, outcome: 'failed' as const, step: 'directory' }],
		['another reason', OLGA, { ...REFUSAL, outcome: 'failed' as const, reason: 'Failed' }]
	] satisfies [string, TraceAuthor, NewTraceRecord][])(
		'records a refusal that differs by %s',
		(_difference, author, record) => {
			const { refusals } = makeScene();
			refusals.claim(OLGA, REFUSAL);

			expect(refusals.claim(author, record)).not.toBeNull();
		}
	);

	it('takes the capitals of an address for the same person, as the trace does', () => {
		const { refusals } = makeScene();
		refusals.claim(OLGA, REFUSAL);

		expect(refusals.claim({ ...OLGA, email: 'Olga.Owner@Example.Test' }, REFUSAL)).toBeNull();
	});

	it('takes refusals that differ only by the ids of what they touch for one, which the person chooses', () => {
		const { refusals } = makeScene();
		const touching = (id: string): NewTraceRecord => ({
			...REFUSAL,
			targets: [
				{ kind: 'bridge', id: 'aaaaaaaaaaaa', change: null },
				{ kind: 'tenant', id, change: null }
			]
		});

		expect(refusals.claim(OLGA, touching('first'))).not.toBeNull();
		expect(refusals.claim(OLGA, touching('second'))).toBeNull();
		expect(refusals.claim(OLGA, touching('third'))).toBeNull();
	});

	it('records every record that tells a change that was made, whatever its outcome says of what came after', () => {
		const { refusals } = makeScene();
		const savedThenFailed: NewTraceRecord = {
			...REFUSAL,
			outcome: 'failed',
			step: 'restart',
			targets: [
				{ kind: 'bridge', id: 'aaaaaaaaaaaa', change: 'changed' },
				{ kind: 'matrix-user', id: '@someone:example.test', change: 'added' }
			]
		};

		for (let call = 0; call < 3; call++) {
			expect(refusals.claim(OLGA, savedThenFailed)).not.toBeNull();
		}
	});

	it('records every change that was made, whoever made it', () => {
		const { refusals } = makeScene();
		const done: NewTraceRecord = { ...REFUSAL, outcome: 'done' };

		for (let call = 0; call < 3; call++) {
			expect(refusals.claim(OLGA, done)).not.toBeNull();
			expect(refusals.claim(ADAM, done)).not.toBeNull();
		}
	});

	it('records every refusal that the command line meets', () => {
		const { refusals } = makeScene();

		for (let call = 0; call < 3; call++) {
			expect(refusals.claim(COMMAND_LINE, REFUSAL)).not.toBeNull();
		}
	});

	it('records the refusal again when the first could not be written, once it was given back', () => {
		const { refusals } = makeScene();
		const first = refusals.claim(OLGA, REFUSAL);
		expect(refusals.claim(OLGA, REFUSAL)).toBeNull();

		first?.release();

		expect(refusals.claim(OLGA, REFUSAL)).not.toBeNull();
	});

	it('holds a bounded number of refusals, forgetting the oldest first', () => {
		const { refusals, advance } = makeScene();
		const refuse = (index: number): NewTraceRecord => ({
			...REFUSAL,
			organizationId: `organization-${String(index)}`
		});
		for (let index = 0; index <= MOST_REMEMBERED_REFUSALS; index++) {
			refusals.claim(OLGA, refuse(index));
			advance(1);
		}

		expect(refusals.claim(OLGA, refuse(MOST_REMEMBERED_REFUSALS))).toBeNull();
		expect(refusals.claim(OLGA, refuse(0))).not.toBeNull();
	});
});
