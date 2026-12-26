import { existsSync } from 'node:fs';

import { defineConfig } from 'vitest/config';

// The contract suites against Graph, run by hand, the TeamsAdapter's and the tenant setup's, each by
// its own command (package.json): their settings come from .env.graph, which docs/setup-m365.md
// describes, and a person signs in when a sign-in page opens. A setting the shell gives keeps its
// value, which the file does not replace (Node 24, checked 2026-12-19), so that the app's private
// key can come from the shell alone.
if (existsSync('.env.graph')) process.loadEnvFile('.env.graph');

export default defineConfig({
	test: {
		include: ['test/contract/graph.contract.ts', 'test/contract/tenant-setup.graph.contract.ts'],
		testTimeout: 10 * 60_000,
		hookTimeout: 10 * 60_000
	}
});
