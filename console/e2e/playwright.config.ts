import { defineConfig, devices } from '@playwright/test';

import { readStack } from './helpers/stack';

// The journeys run against the stack that scripts/start.sh starts: the platform serving the console
// built in console/dist, with the fakes of what it meets. Each runs on a desktop, a tablet and a
// phone as narrow as 320 CSS px, which is where a page that does not reflow shows.
const stack = readStack();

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
		{ name: 'desktop', use: { ...devices['Desktop Chrome'] } },
		{ name: 'tablet', use: { ...devices['Galaxy Tab S4'] } },
		{ name: 'phone', use: { ...devices['Galaxy S9+'] } }
	]
});
