import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

// Vitest's own default in a run: one worker per core but one (vitest 5.1.2, read 2026-12-17).
const DEFAULT_MAX_WORKERS = Math.max(availableParallelism() - 1, 1);

export default defineConfig({
	test: {
		include: ['test/**/*.test.ts'],
		globalSetup: ['test/harness/global-setup.ts'],
		// Nearly every test file starts its own Synapse, and its own bridge or notification service on
		// a database of the run's one Postgres, which allows 500 connections (set in
		// test/harness/postgres.ts). At Vitest's default, a machine with many cores slows each Synapse
		// past the timeouts; one with fewer cores keeps that default.
		maxWorkers: Math.min(4, DEFAULT_MAX_WORKERS),
		testTimeout: 60_000,
		hookTimeout: 180_000
	}
});
