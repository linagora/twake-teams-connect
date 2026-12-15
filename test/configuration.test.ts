import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { makeStandaloneEnv, startBridgeProcess } from './harness/bridge-process.js';
import { LogGuard } from './harness/log-guard.js';
import { makeTeamsEnv, makeTestTeams, toAllowlistSetting } from './harness/teams.js';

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
			BOT_LOCALPART: `Teams ${canary}`,
			TEAMS_ADAPTER: canary,
			FILE_URLS_ENABLED: canary
		});

		expect(await bridge.waitForExit()).toBe(1);
		const report = bridge.stdout
			.map((line) => invalidEnvironmentLine.safeParse(JSON.parse(line)))
			.find((parsed) => parsed.success)?.data;
		expect(report?.invalidSettings.map((setting) => setting.key).sort()).toEqual([
			'ALLOWLIST',
			'APPSERVICE_AS_TOKEN',
			'APPSERVICE_HS_TOKEN',
			'APPSERVICE_ID',
			'APPSERVICE_URL',
			'BOT_LOCALPART',
			'DATABASE_URL',
			'DOUBLE_PUPPET_AS_TOKEN',
			'FILE_URLS_ENABLED',
			'HOMESERVER_NAME',
			'HOMESERVER_URL',
			'HTTP_PORT',
			'LOG_LEVEL',
			'MICROSOFT_CLIENT_ID',
			'MICROSOFT_CLIENT_SECRET',
			'PUBLIC_URL',
			'TEAMS_ADAPTER',
			'TENANTS',
			'TOKEN_ENCRYPTION_KEY',
			'TWAKE_CHAT_URL'
		]);
		expect(logGuard.findViolations(bridge)).toEqual([]);
	});

	it('stops the bridge on an allowlist entry that names an undeclared tenant, listed with the other invalid settings', async () => {
		const logGuard = new LogGuard();
		const undeclared = logGuard.makeCanary();
		const teams = makeTestTeams(['alice']);
		const entry = teams.allowlist[0];
		if (entry === undefined) throw new Error('No allowlist entry');
		const bridge = startBridgeProcess({
			...makeStandaloneEnv('postgres://bridge@127.0.0.1:9/bridge'),
			...makeTeamsEnv(teams),
			PUBLIC_URL: 'http://127.0.0.1:9',
			ALLOWLIST: JSON.stringify([
				{ ...toAllowlistSetting(entry), tenants: [teams.home.name, undeclared] }
			]),
			TOKEN_ENCRYPTION_KEY: `${logGuard.makeCanary()}=`
		});

		expect(await bridge.waitForExit()).toBe(1);
		const report = bridge.stdout
			.map((line) => invalidEnvironmentLine.safeParse(JSON.parse(line)))
			.find((parsed) => parsed.success)?.data;
		expect(report?.invalidSettings.map((setting) => setting.key).sort()).toEqual([
			'ALLOWLIST',
			'TOKEN_ENCRYPTION_KEY'
		]);
		expect(report?.invalidSettings.find((setting) => setting.key === 'ALLOWLIST')?.problem).toMatch(
			/undeclared tenant/
		);
		expect(logGuard.findViolations(bridge)).toEqual([]);
	});
});
