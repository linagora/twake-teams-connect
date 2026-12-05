import { existsSync } from 'node:fs';

import { defineConfig } from 'vitest/config';

// The contract suite against Graph, run by hand: its settings come from .env.graph, which
// docs/setup-m365.md describes, and a person signs in when a sign-in page opens.
if (existsSync('.env.graph')) process.loadEnvFile('.env.graph');

export default defineConfig({
	test: {
		include: ['test/contract/graph.contract.ts'],
		testTimeout: 10 * 60_000,
		hookTimeout: 10 * 60_000
	}
});
