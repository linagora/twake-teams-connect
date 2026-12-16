import { describe, expect, inject, it } from 'vitest';

import { makeStandaloneEnv, startBridge } from './harness/bridge-process.js';
import { LogGuard } from './harness/log-guard.js';
import {
	createDatabase,
	isOpeningNoticeDue,
	migrateUpTo,
	savePortalRoom
} from './harness/postgres.js';
import { findFreePort } from './harness/service-process.js';
import { isLive } from './harness/stack.js';
import { waitUntil } from './harness/wait.js';

describe('the migrations', () => {
	it('let two bridges started together on an empty database both migrate it and run', async () => {
		const env = makeStandaloneEnv(await createDatabase(inject('postgresAdminUrl')));
		const bridges = await Promise.all([
			startBridge(env, await findFreePort()),
			startBridge(env, await findFreePort())
		]);

		for (const bridge of bridges) {
			await waitUntil(() => isLive(bridge.httpUrl), 'both bridges to be live');
		}
		const exitCodes = await Promise.all(bridges.map((bridge) => bridge.process.stop()));

		expect(exitCodes).toEqual([0, 0]);
		const logGuard = new LogGuard();
		expect(bridges.flatMap((bridge) => logGuard.findViolations(bridge.process))).toEqual([]);
	});

	it('leave the portal rooms that a build before the opening notice records, before or during a rollout, without the notice, which would come after their messages', async () => {
		const url = await createDatabase(inject('postgresAdminUrl'));
		await migrateUpTo(url, '0020_portal_room_history');
		await savePortalRoom(url, 'chat-before', '!before:localhost');

		const bridge = await startBridge(makeStandaloneEnv(url), await findFreePort());
		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to be live');
		await bridge.process.stop();
		await savePortalRoom(url, 'chat-during', '!during:localhost');

		expect(await isOpeningNoticeDue(url, 'chat-before')).toBe(false);
		expect(await isOpeningNoticeDue(url, 'chat-during')).toBe(false);
	});
});
