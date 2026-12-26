import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

import { connectDatabase, type DatabaseHandle } from '../src/infra/db.js';
import {
	findBridgeState,
	isBridgeGoing,
	saveBridgeDeleted
} from '../src/platform/bridges/store.js';
import {
	markTenantAccountAssigned,
	saveTenantAccount
} from '../src/platform/connections/accounts.js';
import {
	endTenantSetup,
	saveSetupProgress,
	type SetupProgress
} from '../src/platform/connections/setups.js';
import { createDatabase, migrateFully, PLATFORM_MIGRATIONS } from './harness/postgres.js';

const TENANT = '7b0c2b1e-5f5e-4c0e-9d1a-000000000001';

interface AccountRow {
	readonly account_id: string;
	readonly matrix_user_id: string;
	readonly address: string;
	readonly created_by_setup: boolean;
	readonly is_assigned: boolean;
}

function makeProgress(people: SetupProgress['people']): SetupProgress {
	return {
		organization: 'srv.example.com',
		role: 'partner',
		tenantName: 'Fabrikam Partners',
		kind: 'connect',
		bridgeProgress: 'waiting',
		plan: ['application', 'grant', 'invitation', 'assignment', 'requirement', 'cleanup'],
		done: ['application', 'grant'],
		left: [],
		leftBefore: [],
		running: 'invitation',
		named: people.length,
		invited: 0,
		assigned: 0,
		unassigned: 0,
		kept: 0,
		deleted: 0,
		guestsKept: 0,
		deletedPeople: [],
		people,
		refusal: null,
		interrupted: false,
		removed: false,
		finishUrl: null
	};
}

describe("the accounts and the setups that the platform's database keeps for a bridge's tenants", () => {
	let database: DatabaseHandle;
	let bridges = 0;

	beforeAll(async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateFully(url, PLATFORM_MIGRATIONS);
		database = connectDatabase(url);
	}, 120_000);

	afterAll(async () => {
		await database?.close();
	});

	// A bridge of its own for each case, one per organization.
	const makeBridge = async (state = 'running'): Promise<string> => {
		bridges += 1;
		const id = `bridge-${bridges}`;
		await database.sql`insert into platform.bridges (id, organization_id, server_name, homeserver_url, twake_chat_url, tenants, allowlist, secrets, secrets_key_id, state) values (${id}, ${`organization-${bridges}`}, 'srv.example.com', 'http://homeserver.example.com', 'https://chat.example.com', '{}'::jsonb, '[]'::jsonb, '', '', ${state})`;
		return id;
	};
	const readAccounts = (bridgeId: string): Promise<AccountRow[]> =>
		database.sql<
			AccountRow[]
		>`select account_id, matrix_user_id, address, created_by_setup, assigned_at is not null as is_assigned from platform.tenant_accounts where bridge_id = ${bridgeId} order by account_id`;
	const startSetup = async (bridgeId: string): Promise<void> => {
		// As text: drizzle takes over the client's serializers of JSON, which `sql.json` relies on.
		await database.sql`insert into platform.tenant_setups (bridge_id, tenant_id, state, progress, started_at) values (${bridgeId}, ${TENANT}, 'incomplete', ${JSON.stringify(makeProgress([]))}::jsonb, now())`;
	};
	const readPeople = async (bridgeId: string): Promise<unknown> => {
		const [row] = await database.sql<
			{ people: unknown }[]
		>`select progress -> 'people' as people from platform.tenant_setups where bridge_id = ${bridgeId}`;
		return row?.people;
	};
	const setState = async (bridgeId: string, state: string): Promise<void> => {
		await database.sql`update platform.bridges set state = ${state} where id = ${bridgeId}`;
	};

	it('keeps an account for each account, so that a person whose address changed keeps the account that the earlier address led to', async () => {
		const bridgeId = await makeBridge();
		const target = { bridgeId, tenantId: TENANT };

		await saveTenantAccount(database, target, {
			accountId: 'account-1',
			matrixUserId: '@ada:srv.example.com',
			address: 'Ada@Elsewhere.Test',
			isCreated: true
		});
		await saveTenantAccount(database, target, {
			accountId: 'account-2',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada.new@elsewhere.test',
			isCreated: false
		});
		await markTenantAccountAssigned(database, target, 'account-1');

		expect(await readAccounts(bridgeId)).toEqual([
			{
				account_id: 'account-1',
				matrix_user_id: '@ada:srv.example.com',
				address: 'ada@elsewhere.test',
				created_by_setup: true,
				is_assigned: true
			},
			{
				account_id: 'account-2',
				matrix_user_id: '@ada:srv.example.com',
				address: 'ada.new@elsewhere.test',
				created_by_setup: false,
				is_assigned: false
			}
		]);
	});

	it('keeps an account that a setup made as made by a setup where a later one finds it by its address', async () => {
		const bridgeId = await makeBridge();
		const target = { bridgeId, tenantId: TENANT };
		const record = {
			accountId: 'account-1',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada@elsewhere.test'
		};

		await saveTenantAccount(database, target, { ...record, isCreated: true });
		await saveTenantAccount(database, target, { ...record, isCreated: false });

		expect((await readAccounts(bridgeId)).map(({ created_by_setup }) => created_by_setup)).toEqual([
			true
		]);
	});

	it('writes nothing for a bridge that is being deleted, or is, in the statement itself', async () => {
		const target = (bridgeId: string) => ({ bridgeId, tenantId: TENANT });
		const record = {
			accountId: 'account-1',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada@elsewhere.test',
			isCreated: true
		};
		const rows: Record<string, number> = {};

		for (const state of ['running', 'deleting', 'deleted']) {
			const bridgeId = await makeBridge(state);
			await saveTenantAccount(database, target(bridgeId), record);
			rows[state] = (await readAccounts(bridgeId)).length;
		}

		expect(rows).toEqual({ running: 1, deleting: 0, deleted: 0 });
		expect(isBridgeGoing(await findBridgeState(database, 'bridge-1'))).toBe(false);
		expect(isBridgeGoing('deleting')).toBe(true);
		expect(isBridgeGoing(null)).toBe(true);
	});

	it('writes nothing where the deletion that the statement waits for makes the bridge go, which a read before the statement would not see', async () => {
		const bridgeId = await makeBridge();
		const target = { bridgeId, tenantId: TENANT };
		const locked = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		// A deletion that marked the bridge and has not committed yet: the row is locked.
		const deleting = database.sql.begin(async (transaction) => {
			await transaction`update platform.bridges set state = 'deleting' where id = ${bridgeId}`;
			locked.resolve();
			await release.promise;
		});
		await locked.promise;

		const saving = saveTenantAccount(database, target, {
			accountId: 'account-1',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada@elsewhere.test',
			isCreated: true
		});
		await new Promise((resolve) => setTimeout(resolve, 300));
		release.resolve();
		await deleting;
		await saving;

		expect(await readAccounts(bridgeId)).toEqual([]);
	});

	it("keeps the people of a progress while the bridge lives, and drops them from a write that comes after the bridge's deletion started", async () => {
		const bridgeId = await makeBridge();
		const target = { bridgeId, tenantId: TENANT };
		await startSetup(bridgeId);
		const people = [{ matrixUserId: '@hedy:srv.example.com', reason: 'own domain' as const }];

		await saveSetupProgress(database, target, makeProgress(people));
		const whileItLives = await readPeople(bridgeId);
		await setState(bridgeId, 'deleting');
		await saveSetupProgress(database, target, makeProgress(people));
		const whileItIsDeleted = await readPeople(bridgeId);
		await endTenantSetup(database, target, {
			state: 'incomplete',
			failedStep: 'invitation',
			progress: makeProgress(people)
		});

		expect(whileItLives).toEqual(people);
		expect(whileItIsDeleted).toEqual([]);
		expect(await readPeople(bridgeId)).toEqual([]);
	});

	it("erases the accounts and the people with the bridge's deletion, and a write that follows puts none back", async () => {
		const bridgeId = await makeBridge();
		const target = { bridgeId, tenantId: TENANT };
		await startSetup(bridgeId);
		await saveTenantAccount(database, target, {
			accountId: 'account-1',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada@elsewhere.test',
			isCreated: true
		});
		await saveSetupProgress(
			database,
			target,
			makeProgress([{ matrixUserId: '@hedy:srv.example.com', reason: 'own domain' }])
		);
		await setState(bridgeId, 'deleting');

		await saveBridgeDeleted(database, bridgeId, new Date());
		await saveTenantAccount(database, target, {
			accountId: 'account-2',
			matrixUserId: '@ada:srv.example.com',
			address: 'ada.new@elsewhere.test',
			isCreated: true
		});
		await saveSetupProgress(
			database,
			target,
			makeProgress([{ matrixUserId: '@hedy:srv.example.com', reason: 'own domain' }])
		);

		expect(await readAccounts(bridgeId)).toEqual([]);
		expect(await readPeople(bridgeId)).toEqual([]);
	});
});
