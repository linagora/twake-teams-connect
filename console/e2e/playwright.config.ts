import { defineConfig, devices } from '@playwright/test';

import { readStack } from './helpers/stack';

// The journeys run against the stack that scripts/start.sh starts: the platform serving the console
// built in console/dist, with the fakes of what it meets. Each runs on a desktop, a tablet and a
// phone as narrow as 320 CSS px, which is where a page that does not reflow shows.
const stack = readStack();

// The screenshots of tests/screenshots.spec.ts are taken on request, as E2E_SCREENSHOT_DIR asks, and
// on a desktop's width alone.
const SCREENSHOTS = /screenshots\.spec\.ts/;
const takesScreenshots = process.env['E2E_SCREENSHOT_DIR'] !== undefined;

export default defineConfig({
	testDir: './tests',
	fullyParallel: true,
	// A sign-in goes through the SSO and back, which takes longer on a loaded runner.
	expect: { timeout: 10_000 },
	forbidOnly: process.env['CI'] !== undefined,
	retries: process.env['CI'] === undefined ? 0 : 1,
	reporter: [['list'], ['html', { open: 'never' }]],
	use: {
		baseURL: stack.platformUrl,
		trace: 'retain-on-failure'
	},
	projects: [
		{
			name: 'desktop',
			use: { ...devices['Desktop Chrome'] },
			testIgnore: takesScreenshots ? undefined : SCREENSHOTS
		},
		// The journeys that change the bridge's allowlist, which the bridge applies by starting again,
		// run on the desktop alone: the screens they open run on each.
		{
			name: 'tablet',
			use: { ...devices['Galaxy Tab S4'] },
			testIgnore: SCREENSHOTS,
			grepInvert: /@writes/
		},
		{
			name: 'phone',
			use: { ...devices['Galaxy S9+'] },
			testIgnore: SCREENSHOTS,
			grepInvert: /@writes/
		}
	]
});
