import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { readMigrationHistory } from './harness/postgres.js';

// drizzle applies a migration only when the time its journal gives it is after the newest one the
// database recorded, and skips it with no error otherwise: a migration stamped before the last one
// would never run on a running platform's database. Applied in the journal's order, the times are
// in that order too. The bridge's and the notification service's are checked with the service.
describe("the platform's migrations", () => {
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;

	beforeAll(async () => {
		workplace = await startFakeWorkplace(new Map());
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		expect(failures).toEqual([]);
	});

	it('records each migration of its journal as applied, in the order of the journal', async () => {
		const history = await readMigrationHistory(
			platform.databaseUrl,
			'drizzle-platform',
			'__drizzle_migrations_platform'
		);
		expect(history.listed).not.toEqual([]);
		expect(history.applied).toEqual(history.listed);
	});
});
