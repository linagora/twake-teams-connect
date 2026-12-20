import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION, hideRegistrationTokens } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';
import { makeTestTeams, toTenantSetting } from './harness/teams.js';

const ORGANIZATION = 'org-connections';

// The bridge starts with its home tenant alone: the tenants a tenant admin connects come after.
const teams = makeTestTeams([]);

interface AskedConnection {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: string;
	readonly url: string;
	readonly expiresAt: string;
}

describe('a platform admin asks for a connection URL', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId: string;

	const ask = (role: string, id: string = bridgeId) =>
		platform.callApi('POST', `/bridges/${id}/connections`, { role });

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, synapse }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: teams.twakeChatUrl,
			tenants: { home: toTenantSetting(teams.home) }
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		hideRegistrationTokens(platform, workplace, bridgeId);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it("gives a platform admin a connection URL under the platform's public address, from the API and the command line, and keeps no token", async () => {
		const asked = await ask('partner');
		const fromCommandLine = JSON.parse(
			await platform.runCli(['bridges', 'connection-url', bridgeId, '--role', 'partner'])
		) as AskedConnection;

		const connection = asked.body as AskedConnection;
		expect(asked.status).toBe(201);
		expect(connection).toMatchObject({ bridgeId, role: 'partner' });
		expect(connection.url).toMatch(
			new RegExp(`^${platform.publicUrl.replaceAll('.', '\\.')}/connect/[A-Za-z0-9_-]{43}$`)
		);
		expect(Date.parse(connection.expiresAt)).toBeGreaterThan(Date.now());
		expect(fromCommandLine).toMatchObject({ bridgeId, role: 'partner' });
		expect(fromCommandLine.url).not.toBe(connection.url);
		// The platform keeps the hash of each token alone: the dump of its database holds no URL's.
		const tokens = [connection.url, fromCommandLine.url].map(
			(url) => new URL(url).pathname.split('/').at(-1) ?? ''
		);
		for (const token of tokens) platform.logGuard.addCanary(token);
		const dump = await platform.dumpDatabase();
		for (const token of tokens) expect(dump).not.toContain(token);
	});

	it('refuses a connection URL for the home tenant while the bridge has one, for a bridge that does not exist and for a role it does not know', async () => {
		const answers = [
			await ask('home'),
			await ask('partner', '0123456789ab'),
			await ask('guest'),
			await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {}),
			await platform.callApi('POST', `/bridges/${bridgeId}/connections`, { role: 'partner' }, {})
		];
		const withoutRole = await platform.runCliToItsEnd(['bridges', 'connection-url', bridgeId]);

		expect(answers.map(({ status }) => status)).toEqual([409, 404, 400, 400, 401]);
		expect(answers[0]?.body).toEqual({ error: 'home tenant exists' });
		expect(withoutRole.exitCode).toBe(1);
		expect(withoutRole.stderr.join('\n')).toMatch(
			/connection-url <bridge id> --role <home\|partner>/
		);
	});
});
