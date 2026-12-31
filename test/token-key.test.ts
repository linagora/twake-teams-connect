import { randomUUID } from 'node:crypto';
import { describe, expect, inject, it } from 'vitest';

import {
	findBridgePorts,
	makeStandaloneEnv,
	startBridgeOn,
	type RunningBridge
} from './harness/bridge-process.js';
import { parseLogLines } from './harness/log-guard.js';
import { createDatabase, migrateFully, saveLink } from './harness/postgres.js';
import { isLive } from './harness/stack.js';
import { findFreePort } from './harness/service-process.js';
import { waitUntil } from './harness/wait.js';

const REFUSAL = 'links sealed under another key than TOKEN_ENCRYPTION_KEY';

// A bridge that starts on a database whose one link another key sealed.
async function startOnLinkSealedOtherwise(brokenAt: Date | null): Promise<RunningBridge> {
	const adminUrl = inject('postgresAdminUrl');
	const databaseUrl = await createDatabase(adminUrl);
	await migrateFully(databaseUrl);
	await saveLink(
		adminUrl,
		new URL(databaseUrl).pathname.slice(1),
		{
			matrixUserId: `@${randomUUID().slice(0, 8)}:localhost`,
			tenantId: randomUUID(),
			kind: 'licensed',
			teamsUserId: randomUUID(),
			brokenAt
		},
		'another-key'
	);
	return startBridgeOn(makeStandaloneEnv(databaseUrl), await findBridgePorts(await findFreePort()));
}

describe('the key that seals the links', () => {
	it("stops the bridge at its start when it is not the links', counts them in its log, and leaves them as they are for the right key", async () => {
		const bridge = await startOnLinkSealedOtherwise(null);

		expect(await bridge.process.waitForExit()).toBe(1);
		const lines = parseLogLines(bridge.process);
		expect(lines.filter(({ msg }) => msg === REFUSAL)).toEqual([
			expect.objectContaining({ level: 'error', links: 1 })
		]);
		expect(lines.at(-1)).toMatchObject({
			level: 'fatal',
			msg: 'bridge failed to start',
			error: { type: 'LinksSealedOtherwiseError' }
		});
	}, 60_000);

	it("does not stop the bridge for a broken link, whose token its user's next sign-in replaces", async () => {
		const bridge = await startOnLinkSealedOtherwise(new Date());

		await waitUntil(() => isLive(bridge.httpUrl), 'the bridge to run');
		expect(await bridge.process.stop()).toBe(0);
		expect(parseLogLines(bridge.process).filter(({ msg }) => msg === REFUSAL)).toEqual([]);
	}, 60_000);
});
