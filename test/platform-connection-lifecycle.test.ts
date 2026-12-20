import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	SERVER_NAME,
	startOrganizationSynapse,
	type OrganizationSynapse
} from './harness/synapse.js';

// A bridge that waits for its home tenant takes a partner tenant's connection with no process to
// restart, which keeps these tests short: its URLs live the same life as a running bridge's.
const WAITING_ORGANIZATION = 'org-lifecycle-waiting';
const SHORT_LIFETIME_ORGANIZATION = 'org-lifecycle-short';
const TWAKE_CHAT_URL = 'https://chat.example.org';
const SHORT_LIFETIME_SECONDS = 6;
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// What the admin API tells of a connection URL it gives.
interface AskedConnection {
	readonly id: string;
	readonly bridgeId: string;
	readonly role: string;
	readonly url: string;
	readonly expiresAt: string;
}

describe('the life of a connection URL', () => {
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	// A platform whose connection URLs serve for a few seconds only, for the tests that wait for one
	// to expire.
	let shortLived: RunningPlatform;
	let waitingId = '';
	let shortLivedId = '';

	const createWaitingBridge = async (
		target: RunningPlatform,
		organizationId: string
	): Promise<string> => {
		const created = await target.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: synapse.url,
			twakeChatUrl: TWAKE_CHAT_URL
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		return (created.body as { id: string }).id;
	};
	const ask = (target: RunningPlatform, bridgeId: string, role: string) =>
		target.callApi('POST', `/bridges/${bridgeId}/connections`, { role });

	beforeAll(async () => {
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(new Map());
		microsoft = await startFakeMicrosoft();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		shortLived = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				...microsoft.platformSettings,
				PLATFORM_CONNECTION_URL_LIFETIME_SECONDS: String(SHORT_LIFETIME_SECONDS)
			}
		});
		for (const started of [platform, shortLived]) {
			started.logGuard.addCanary(microsoft.clientSecret);
			// The platform's app registration lists the redirect URIs of the connection, as its script adds.
			await microsoft.control.registerRedirectUri(makeConsentRedirectUri(started.publicUrl));
			await microsoft.control.registerRedirectUri(makeSignInRedirectUri(started.publicUrl));
		}
		waitingId = await createWaitingBridge(platform, WAITING_ORGANIZATION);
		shortLivedId = await createWaitingBridge(shortLived, SHORT_LIFETIME_ORGANIZATION);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
		expect(shortLived.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = [...((await platform?.stop()) ?? []), ...((await shortLived?.stop()) ?? [])];
		await microsoft?.close();
		await workplace?.close();
		await synapse?.remove();
		expect(failures).toEqual([]);
	});

	it('serves a URL for seven days unless the platform is set to another time, and refuses a time that is no number of seconds', async () => {
		const before = Date.now();
		const byDefault = await ask(platform, waitingId, 'partner');
		const shortBefore = Date.now();
		const short = await ask(shortLived, shortLivedId, 'partner');
		const shortAfter = Date.now();

		expect(byDefault.status).toBe(201);
		const defaultExpiry = Date.parse((byDefault.body as AskedConnection).expiresAt);
		expect(defaultExpiry).toBeGreaterThanOrEqual(before + SEVEN_DAYS_MS);
		expect(defaultExpiry).toBeLessThanOrEqual(Date.now() + SEVEN_DAYS_MS);
		expect(short.status).toBe(201);
		const shortExpiry = Date.parse((short.body as AskedConnection).expiresAt);
		expect(shortExpiry).toBeGreaterThanOrEqual(shortBefore + SHORT_LIFETIME_SECONDS * 1000);
		expect(shortExpiry).toBeLessThanOrEqual(shortAfter + SHORT_LIFETIME_SECONDS * 1000);
		for (const lifetime of ['a week', '0', '1.5', '-60']) {
			await expect(
				startPlatform(inject('postgresAdminUrl'), workplace, {
					settings: {
						...microsoft.platformSettings,
						PLATFORM_CONNECTION_URL_LIFETIME_SECONDS: lifetime
					}
				})
			).rejects.toThrow(/PLATFORM_CONNECTION_URL_LIFETIME_SECONDS/);
		}
	});
});
