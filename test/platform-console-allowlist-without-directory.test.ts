import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';

const SERVER_NAME = 'acme.example.test';
const ORGANIZATION = 'acme';
const PLATFORM_ADMIN: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const ADAM = `@adam:${SERVER_NAME}`;
const HOME = { id: randomUUID(), name: 'Acme Home', emailDomains: [SERVER_NAME] };

// A platform that holds no credential for Twake Workplace's directory: only its platform admins sign
// in, and the allowlist they stand in for the organization's admin to keep is told without names.
describe("the console's allowlist on a platform with no directory", () => {
	let sso: FakeSso;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let admin: ConsoleSession;
	let bridgeId = '';

	beforeAll(async () => {
		sso = await startFakeSso();
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [PLATFORM_ADMIN.email] }
		});
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`,
			tenants: { home: HOME, partners: [] }
		});
		expect(created.status).toBe(201);
		bridgeId = (created.body as { id: string }).id;
		const listed = await platform.callApi('PUT', `/bridges/${bridgeId}/allowlist`, [
			{ matrixUserId: ADAM, email: 'adam@acme.example.test', tenants: [HOME.name] }
		]);
		expect(listed.status).toBe(200);
		admin = makeConsoleClient(platform, sso).signIn(PLATFORM_ADMIN);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('tells the entries and their links with no name and no flag, and says that no directory is set up', async () => {
		const answer = await admin.call('GET', `/organizations/${ORGANIZATION}/allowlist`);

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({
			bridge: { state: 'running' },
			directory: 'unconfigured',
			entries: [{ matrixUserId: ADAM, person: { state: 'unknown' } }]
		});
	});

	it('says that no directory is set up to a search, and refuses to add a person it cannot tell is listed', async () => {
		const search = await admin.call('GET', `/organizations/${ORGANIZATION}/directory?q=adam`);
		const added = await admin.call(
			'PUT',
			`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(`@moe:${SERVER_NAME}`)}`,
			{}
		);

		expect(search).toMatchObject({ status: 503, body: { error: 'unconfigured' } });
		expect(added).toMatchObject({ status: 503, body: { error: 'unavailable' } });
	});

	it('takes a person off the allowlist, which needs no directory', async () => {
		const answer = await admin.call(
			'DELETE',
			`/organizations/${ORGANIZATION}/allowlist/${encodeURIComponent(ADAM)}`
		);

		expect(answer.status).toBe(200);
		const after = await platform.callApi('GET', `/bridges/${bridgeId}`);
		expect((after.body as { allowlist: unknown }).allowlist).toEqual([]);
	}, 120_000);
});
