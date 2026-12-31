import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	createDatabase,
	migrateFully,
	migrateUpTo,
	PLATFORM_MIGRATIONS,
	readMayBeRegistered,
	readMigrationHistory,
	saveBridgesWithoutRegistrationMark,
	type BridgeWithoutRegistrationMark
} from './harness/postgres.js';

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

// The build before the platform kept whether the control plane may hold a bridge's registrations
// saved nothing before it first asked the control plane to register one, so that nothing proves of
// any bridge it made that it was never registered: the migration counts each of them as one that may
// be, and the deletion of each still asks the control plane.
describe('the migration that records whether the control plane may hold a bridge', () => {
	const EARLIER: readonly BridgeWithoutRegistrationMark[] = [
		{ id: 'a00000000001', organizationId: 'creating', state: 'creating' },
		{ id: 'a00000000002', organizationId: 'waiting', state: 'waiting for its home tenant' },
		{ id: 'a00000000003', organizationId: 'running', state: 'running' },
		{ id: 'a00000000004', organizationId: 'deleting', state: 'deleting' },
		{ id: 'a00000000005', organizationId: 'deleted', state: 'deleted' }
	];

	it('counts each bridge of the build before it as one that may be registered, and a bridge saved after it as one that is not', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0019_agreements', PLATFORM_MIGRATIONS);
		await saveBridgesWithoutRegistrationMark(url, EARLIER);

		await migrateFully(url, PLATFORM_MIGRATIONS);
		const later = { id: 'b00000000001', organizationId: 'later', state: 'creating' } as const;
		await saveBridgesWithoutRegistrationMark(url, [later]);

		const marks = await Promise.all(
			[...EARLIER, later].map(async ({ id }) => [id, await readMayBeRegistered(url, id)] as const)
		);
		expect(Object.fromEntries(marks)).toEqual({
			a00000000001: true,
			a00000000002: true,
			a00000000003: true,
			a00000000004: true,
			a00000000005: true,
			b00000000001: false
		});
	}, 120_000);
});
