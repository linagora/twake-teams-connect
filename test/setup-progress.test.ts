import { describe, expect, it } from 'vitest';

import { listStepsLeftAgain } from '../src/platform/connections/setup-run.js';
import { findStopStep } from '../src/platform/connections/setups.js';
import type { SetupStep } from '../src/platform/schema.js';

// What a setup's progress says of its steps: the one that a stop of the platform, or an error that nobody
// expected, broke, which the page, the record and the trace name, and those that a session left as the
// session before it had, which its page names.

const HOME_PLAN: readonly SetupStep[] = [
	'application',
	'grant',
	'assignment',
	'requirement',
	'cleanup'
];

describe('the step that a stop interrupted', () => {
	it('is the step that was running', () => {
		expect(
			findStopStep({ plan: HOME_PLAN, done: ['application'], left: [], running: 'grant' })
		).toBe('grant');
	});

	it('is the next step, not the last done, when the stop comes between two steps', () => {
		expect(
			findStopStep({
				plan: HOME_PLAN,
				done: ['application', 'grant'],
				left: [],
				running: null
			})
		).toBe('assignment');
		expect(findStopStep({ plan: HOME_PLAN, done: [], left: [], running: null })).toBe(
			'application'
		);
	});

	it('goes past the steps that were left, as well as those that were done', () => {
		expect(
			findStopStep({
				plan: HOME_PLAN,
				done: ['application'],
				left: [{ step: 'grant', reason: 'refused' }],
				running: null
			})
		).toBe('assignment');
	});

	it('is the last step of the plan where none is left to make', () => {
		expect(
			findStopStep({
				plan: HOME_PLAN,
				done: ['application', 'grant', 'assignment'],
				left: [
					{ step: 'requirement', reason: 'refused' },
					{ step: 'cleanup', reason: 'refused' }
				],
				running: null
			})
		).toBe('cleanup');
	});
});

describe('the steps that a session left as the session before it had', () => {
	const REFUSED = { step: 'deletion', reason: 'refused' } as const;

	it('are those that both left for the same reason, in the order they were left', () => {
		expect(
			listStepsLeftAgain({
				left: [
					{ step: 'invitation', reason: 'guest invite settings' },
					REFUSED,
					{ step: 'cleanup', reason: 'refused' }
				],
				leftBefore: [REFUSED, { step: 'invitation', reason: 'guest invite settings' }]
			})
		).toEqual(['invitation', 'deletion']);
	});

	it('are none where the session before left nothing, left it for another reason, or left another step', () => {
		for (const leftBefore of [
			[],
			[{ step: 'deletion', reason: 'microsoft unavailable' }],
			[{ step: 'requirement', reason: 'refused' }]
		] as const) {
			expect(listStepsLeftAgain({ left: [REFUSED], leftBefore: [...leftBefore] })).toEqual([]);
		}
	});

	it('are none for a reason that does not say that the same thing stopped the step', () => {
		for (const reason of ['people left', 'assignment left', 'unknown', 'platform stopped']) {
			const left = [{ step: 'assignment' as const, reason }];
			expect(listStepsLeftAgain({ left, leftBefore: left }), reason).toEqual([]);
		}
	});
});
