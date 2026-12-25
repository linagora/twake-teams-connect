import { describe, expect, it } from 'vitest';

import { findStopStep } from '../src/platform/connections/setups.js';
import type { SetupStep } from '../src/platform/schema.js';

// The step that a stop of the platform, or an error that nobody expected, broke in a setup: the page,
// the record and the trace name it.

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
