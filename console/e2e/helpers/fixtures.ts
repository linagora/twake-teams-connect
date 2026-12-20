import AxeBuilder from '@axe-core/playwright';
import { test as base, expect, type Page } from '@playwright/test';

import { readStack, type Stack } from './stack';

interface Fixtures {
	readonly stack: Stack;
}

// The journeys' `test`: the stack's addresses, and three checks on every page a test opens, which
// fail it when one is broken: no content security policy violation in the browser's console, no
// error the page did not catch, and no request to any address but the platform's and the SSO's, so
// that a console without a PostHog key sends nothing to a third party.
export const test = base.extend<Fixtures>({
	// Playwright asks a fixture for a destructuring pattern, even when it needs no other fixture.
	// eslint-disable-next-line no-empty-pattern
	stack: async ({}, use) => {
		await use(readStack());
	},
	page: async ({ page, stack }, use) => {
		const violations: string[] = [];
		const errors: string[] = [];
		const origins = new Set<string>();
		page.on('console', (message) => {
			if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
				violations.push(message.text());
			}
		});
		page.on('pageerror', (error) => {
			errors.push(error.message);
		});
		page.on('request', (request) => {
			const url = new URL(request.url());
			if (url.protocol === 'http:' || url.protocol === 'https:') origins.add(url.origin);
		});

		await use(page);

		const own = [new URL(stack.platformUrl).origin, new URL(stack.ssoUrl).origin];
		expect(violations).toEqual([]);
		expect(errors).toEqual([]);
		expect([...origins].filter((origin) => !own.includes(origin))).toEqual([]);
	}
});

export { expect };

// The page has come to rest: no transition and no animation that ends is still running, as when a
// dialog opens or a button takes its hover color. What loops, as a spinner, is no motion toward a
// state. Axe reads the colors the page shows at that moment, which a transition makes a mix of two.
async function waitForStillness(page: Page): Promise<void> {
	await page.waitForFunction(() =>
		document
			.getAnimations()
			.every(
				(animation) =>
					animation.playState !== 'running' ||
					animation.effect?.getComputedTiming().iterations === Infinity
			)
	);
}

// The page has no accessibility violation of WCAG 2.0 and 2.1, levels A and AA, which RGAA 4.1 and
// EN 301 549 ask for.
export async function expectNoA11yViolations(page: Page): Promise<void> {
	await waitForStillness(page);
	const results = await new AxeBuilder({ page })
		.withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
		.analyze();
	expect(results.violations).toEqual([]);
}
