import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { startBridgeProcess } from './harness/bridge-process.js';
import { LogGuard } from './harness/log-guard.js';

const invalidEnvironmentLine = z.object({
	level: z.literal('fatal'),
	invalidSettings: z.array(z.object({ key: z.string(), problem: z.string() }))
});

describe('the configuration', () => {
	it('stops the bridge on an invalid environment and lists every invalid key, never a value', async () => {
		const logGuard = new LogGuard();
		const canary = logGuard.makeCanary();
		const bridge = startBridgeProcess({
			APPSERVICE_URL: `not a URL ${canary}`,
			APPSERVICE_AS_TOKEN: 'short',
			HTTP_PORT: canary,
			LOG_LEVEL: canary,
			BOT_LOCALPART: `Teams ${canary}`
		});

		expect(await bridge.waitForExit()).toBe(1);
		const report = bridge.stdout
			.map((line) => invalidEnvironmentLine.safeParse(JSON.parse(line)))
			.find((parsed) => parsed.success)?.data;
		expect(report?.invalidSettings.map((setting) => setting.key).sort()).toEqual([
			'APPSERVICE_AS_TOKEN',
			'APPSERVICE_HS_TOKEN',
			'APPSERVICE_ID',
			'APPSERVICE_URL',
			'BOT_LOCALPART',
			'DATABASE_URL',
			'HOMESERVER_NAME',
			'HOMESERVER_URL',
			'HTTP_PORT',
			'LOG_LEVEL'
		]);
		expect(logGuard.findViolations(bridge)).toEqual([]);
	});
});
