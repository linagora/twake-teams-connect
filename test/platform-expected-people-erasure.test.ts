import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { signAgreement } from './harness/agreements.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { expireConnection, markConnectionUsed, readExpectedPeople } from './harness/postgres.js';
import { waitUntil } from './harness/wait.js';

// The platform keeps the people chosen with a connection URL (#511) while a tenant can connect through it.
// A use and a revocation erase them at once: a pass, at the platform's start and then every hour, erases
// those of the URLs that expired, and of a use that a stop of the platform cut short.
const ORGANIZATION = 'org-people-erasure';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
const HOUR_MS = 3_600_000;
const PERSON = { matrixUserId: `@ana:${SERVER_NAME}`, email: 'ana@elsewhere.test' };

describe('the erasure of the people chosen with a connection URL', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';

	// A URL of the bridge that chooses the person, by its id.
	const askUrl = async (): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {
			role: 'partner',
			people: [PERSON]
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		return (asked.body as { id: string }).id;
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }]])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		platform.logGuard.addCanary(PERSON.email);
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('erases those of a URL that expired and of one used over an hour ago, and keeps those of a URL that is pending or was used just now', async () => {
		const [pending, expired, usedLongAgo, usedNow] = [
			await askUrl(),
			await askUrl(),
			await askUrl(),
			await askUrl()
		];
		const { databaseUrl } = platform;
		await expireConnection(databaseUrl, expired);
		await markConnectionUsed(
			databaseUrl,
			usedLongAgo,
			randomUUID(),
			new Date(Date.now() - 2 * HOUR_MS)
		);
		await markConnectionUsed(databaseUrl, usedNow, randomUUID());

		await platform.restart();

		await waitUntil(
			async () =>
				platform
					.findLogLines('connection people erased')
					.some(({ connections }) => connections === 2),
			'the platform to tell that it erased the people of two URLs',
			{ timeoutMs: 30_000 }
		);
		expect(await readExpectedPeople(databaseUrl, bridgeId)).toEqual({
			[pending]: [PERSON],
			[expired]: [],
			[usedLongAgo]: [],
			[usedNow]: [PERSON]
		});
		expect(platform.findLogLines('connection people erasure failed')).toEqual([]);
	}, 120_000);
});
