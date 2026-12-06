import { describe, expect, inject, it } from 'vitest';

import { findFreePort, makeStandaloneEnv, startBridge } from './harness/bridge-process.js';
import { LogGuard } from './harness/log-guard.js';
import { createDatabase } from './harness/postgres.js';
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
});
