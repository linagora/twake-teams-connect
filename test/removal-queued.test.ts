import { describe, expect, inject, it } from 'vitest';

import { connectDatabase, type DatabaseHandle } from '../src/infra/db.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../src/infra/logger.js';
import { queueBridgeRemoval } from '../src/modules/removal/bridge-removal.js';
import { hasRemovalToQueue } from '../src/modules/removal/queued.js';
import { createDatabase, migrateFully, migrateUpTo, savePortalRoom } from './harness/postgres.js';

// The last migration before the table that records a removal.
const BEFORE_REMOVALS = '0028_sign_in_offers';
const WITH_REMOVALS = '0029_bridge_removal';

// Runs the work on a database migrated up to the tag, or as far as this build goes where there is
// none, and closes it.
async function withMigratedDatabase(
	lastTag: string | null,
	work: (database: DatabaseHandle, url: string) => Promise<void>
): Promise<void> {
	const url = await createDatabase(inject('postgresAdminUrl'));
	await (lastTag === null ? migrateFully(url) : migrateUpTo(url, lastTag));
	const database = connectDatabase(url);
	try {
		await work(database, url);
	} finally {
		await database.close();
	}
}

// What the platform asks of the database of a bridge it deletes, which may date from before the
// table that records a removal: whether a start as a removal has something to do.
describe('whether a bridge has a removal to queue', () => {
	it('is so for a database older than the record of removals, as a bridge deleted across an upgrade has, when it holds a portal room', async () => {
		await withMigratedDatabase(BEFORE_REMOVALS, async (database, url) => {
			await savePortalRoom(url, 'chat', '!room:localhost');

			expect(await hasRemovalToQueue(database)).toBe(true);
		});
	});

	it('is so for a bridge whose only mark is a direct chat with a person, whom the removal tells', async () => {
		await withMigratedDatabase(WITH_REMOVALS, async (database) => {
			await database.sql`
				insert into bot_direct_chats (room_id, user_id) values ('!chat:localhost', '@dora:localhost')
			`;

			expect(await hasRemovalToQueue(database)).toBe(true);
		});
	});

	it('is not so for a bridge that opened no room and no chat, whatever its database dates from', async () => {
		await withMigratedDatabase(BEFORE_REMOVALS, async (older) => {
			expect(await hasRemovalToQueue(older)).toBe(false);
		});
		await withMigratedDatabase(WITH_REMOVALS, async (current) => {
			expect(await hasRemovalToQueue(current)).toBe(false);
		});
	});

	it('is not so once a removal was queued, whatever the bridge holds', async () => {
		await withMigratedDatabase(WITH_REMOVALS, async (database, url) => {
			await savePortalRoom(url, 'chat', '!room:localhost');
			await database.sql`insert into bridge_removal default values`;

			expect(await hasRemovalToQueue(database)).toBe(false);
		});
	});
});

describe('what the removal of a bridge queues for its direct chats', () => {
	it('drops the pending checks of the chats, which the bot leaves, so that no check opens a new chat after the removal', async () => {
		// The removal runs as the bridge starts, on the schema of its build.
		await withMigratedDatabase(null, async (database) => {
			await database.sql`
				insert into bot_direct_chats (room_id, user_id) values ('!chat:localhost', '@dora:localhost')
			`;
			await database.sql`
				insert into bot_direct_chat_checks (room_id, user_id) values ('!chat:localhost', '@dora:localhost')
			`;

			await queueBridgeRemoval({
				database,
				logger: makeLogger(BRIDGE_SERVICE_NAME, 'silent'),
				deleteEndedSubscriptions: () => Promise.resolve()
			});

			expect(await database.sql`select room_id from bot_direct_chat_checks`).toHaveLength(0);
		});
	});
});
