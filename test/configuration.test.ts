import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { makeStandaloneEnv, startBridgeProcess } from './harness/bridge-process.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';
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
			FILE_URLS_ENABLED: canary,
			BRIDGE_LANGUAGE: canary,
			PERSON_LANGUAGES_FROM_TWAKE_CHAT: canary,
			PERSON_LANGUAGE_PAUSE_SECONDS: canary,
			BEING_REMOVED: canary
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
			'BEING_REMOVED',
			'BOT_LOCALPART',
			'BRIDGE_LANGUAGE',
			'DATABASE_URL',
			'DOUBLE_PUPPET_AS_TOKEN',
			'FILE_URLS_ENABLED',
			'HOMESERVER_NAME',
			'HOMESERVER_URL',
			'HTTP_PORT',
			'LOG_LEVEL',
			'MICROSOFT_CLIENT_ID',
			'MICROSOFT_CLIENT_SECRET',
			'PERSON_LANGUAGES_FROM_TWAKE_CHAT',
			'PERSON_LANGUAGE_PAUSE_SECONDS',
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

	it('takes an allowlist entry that names, among its own tenants, those being prepared, and stops the bridge on one that names a tenant undeclared or not its own', async () => {
		const logGuard = new LogGuard();
		const undeclared = logGuard.makeCanary();
		const teams = makeTestTeams(['alice']);
		const entry = teams.allowlist[0];
		if (entry === undefined) throw new Error('No allowlist entry');
		// Each bridge also holds an invalid key, so that it stops on its settings alone, as it would
		// with no database: what it says of ALLOWLIST is what each entry changes.
		const startWith = (change: object): ReturnType<typeof startBridgeProcess> =>
			startBridgeProcess({
				...makeStandaloneEnv('postgres://bridge@127.0.0.1:9/bridge'),
				...makeTeamsEnv(teams),
				PUBLIC_URL: 'http://127.0.0.1:9',
				ALLOWLIST: JSON.stringify([{ ...toAllowlistSetting(entry), ...change }]),
				TOKEN_ENCRYPTION_KEY: `${logGuard.makeCanary()}=`
			});
		const own = startWith({ preparing: [teams.partner.name] });
		const none = startWith({ preparing: [] });
		const notOwn = startWith({ tenants: [teams.home.name], preparing: [teams.partner.name] });
		const unknown = startWith({ preparing: [undeclared] });
		const bridges = [own, none, notOwn, unknown];

		const exits = await Promise.all(bridges.map((bridge) => bridge.waitForExit()));

		expect(exits).toEqual([1, 1, 1, 1]);
		const problems = bridges.map(
			(bridge) =>
				bridge.stdout
					.map((line) => invalidEnvironmentLine.safeParse(JSON.parse(line)))
					.find((parsed) => parsed.success)
					?.data.invalidSettings.find((setting) => setting.key === 'ALLOWLIST')?.problem ?? null
		);
		expect(problems).toEqual([
			null,
			null,
			'Names a tenant that the entry does not name at 0.preparing',
			'Names an undeclared tenant at 0.preparing'
		]);
		for (const bridge of bridges) expect(logGuard.findViolations(bridge)).toEqual([]);
	});

	it("stops the bridge with both a client secret and a certificate, neither, or a key that is not the certificate's or not RSA, and names the setting, never the key", async () => {
		const certificate = makeTestCertificate();
		const otherKey = makeTestCertificate().privateKeyPem;
		const ellipticKey = generateKeyPairSync('ec', { namedCurve: 'P-256' })
			.privateKey.export({ type: 'pkcs8', format: 'pem' })
			.toString();
		const logGuard = new LogGuard();
		for (const key of [certificate.privateKeyPem, otherKey, ellipticKey]) {
			logGuard.addCanary(getKeyCanary(key));
		}
		const env = {
			...makeStandaloneEnv('postgres://bridge@127.0.0.1:9/bridge'),
			PUBLIC_URL: 'http://127.0.0.1:9'
		};
		const withoutSecret = { ...env, MICROSOFT_CLIENT_SECRET: '' };
		const both = startBridgeProcess({
			...env,
			MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: certificate.privateKeyPem
		});
		const neither = startBridgeProcess(withoutSecret);
		// A certificate on one line, its line breaks written \n, as a setting may hold it, after which
		// a line break may remain.
		const mismatched = startBridgeProcess({
			...withoutSecret,
			MICROSOFT_CLIENT_CERTIFICATE: `${certificate.certificatePem.trimEnd().replaceAll('\n', '\\n')}\n`,
			MICROSOFT_CLIENT_PRIVATE_KEY: otherKey
		});
		const elliptic = startBridgeProcess({
			...withoutSecret,
			MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: ellipticKey
		});

		for (const [bridge, key, problem] of [
			[both, 'MICROSOFT_CLIENT_SECRET', /^Both a client secret and a certificate/],
			[neither, 'MICROSOFT_CLIENT_SECRET', /^Neither a client secret nor/],
			[mismatched, 'MICROSOFT_CLIENT_PRIVATE_KEY', /^Not the certificate’s private key$/],
			[elliptic, 'MICROSOFT_CLIENT_PRIVATE_KEY', /^Not an RSA private key$/]
		] as const) {
			expect(await bridge.waitForExit()).toBe(1);
			const report = bridge.stdout
				.map((line) => invalidEnvironmentLine.safeParse(JSON.parse(line)))
				.find((parsed) => parsed.success)?.data;
			expect(report?.invalidSettings.map((setting) => setting.key)).toEqual([key]);
			expect(report?.invalidSettings[0]?.problem).toMatch(problem);
			expect(logGuard.findViolations(bridge)).toEqual([]);
		}
	});
});
