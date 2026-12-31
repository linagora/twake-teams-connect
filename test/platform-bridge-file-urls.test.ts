import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION, hideRegistrationTokens } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { saveFileUrlRecord } from './harness/postgres.js';
import { SERVER_NAME } from './harness/synapse.js';

const ORGANIZATION = 'org-files';
// An organization whose bridge waits for its home tenant, registered nowhere and without a process.
const WAITING_ORGANIZATION = 'org-files-waiting';
const WAITING = 'waiting for its home tenant';
const UNKNOWN_BRIDGE = '0123456789ab';
const TENANTS = {
	home: { id: randomUUID(), name: 'Contoso', emailDomains: ['contoso.test'] },
	partners: []
};
const MEDIA_PATH = '/_matrix/client/v1/media/download/';

interface Bridge {
	readonly id: string;
	readonly state: string;
	readonly running: boolean;
	readonly fileUrlsEnabled: boolean;
}

interface TraceRecord {
	readonly action: string;
	readonly outcome: string;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe("a platform admin turns a bridge's file URLs off", () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let bridgeId = '';
	let waitingId = '';
	// The secret of a file URL made while the bridge had them.
	const secret = randomBytes(32).toString('base64url');

	const createBridge = async (organizationId: string, extra: object): Promise<Bridge> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: 'https://chat.example.org',
			...extra
		});
		expect(answer.status).toBe(201);
		return answer.body as Bridge;
	};
	const putFileUrls = (id: string, body: unknown) =>
		platform.callApi('PUT', `/bridges/${id}/file-urls`, body);
	const readBridge = async (id: string): Promise<Bridge> =>
		(await platform.callApi('GET', `/bridges/${id}`)).body as Bridge;
	// Opens the file URL as its reader does, and says whether the bridge asked the homeserver for the
	// file, which a bridge without file URLs never does. The fake homeserver has no such file, so that
	// the reader gets the page of a file that is gone either way.
	const isFileAskedFor = async (): Promise<boolean> => {
		const countAsked = (): number =>
			homeserver.requests.filter(({ path }) => path.startsWith(MEDIA_PATH)).length;
		const before = countAsked();
		const answer = await fetch(`${platform.publicUrl}/bridges/${bridgeId}/files/${secret}`);
		expect(answer.status).toBe(404);
		return countAsked() > before;
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map(
				[ORGANIZATION, WAITING_ORGANIZATION].map((organization) => [
					organization,
					{ chartVersion: CHART_VERSION }
				])
			)
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace);
		platform.logGuard.addCanary(secret);
		const bridge = await createBridge(ORGANIZATION, { tenants: TENANTS });
		bridgeId = bridge.id;
		hideRegistrationTokens(platform, workplace, bridgeId);
		expect(bridge).toMatchObject({ running: true, fileUrlsEnabled: true });
		waitingId = (await createBridge(WAITING_ORGANIZATION, {})).id;
		const databaseUrl = new URL(inject('postgresAdminUrl'));
		databaseUrl.pathname = `/teamsconnect_${bridgeId}`;
		await saveFileUrlRecord(databaseUrl.toString(), {
			secret,
			eventId: '$file',
			roomId: '!room:localhost',
			contentUri: 'mxc://localhost/file',
			expiresAt: new Date(Date.now() + 60 * 60 * 1000)
		});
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

	it('from the command line, which starts the bridge again without them, those made before included, and on again from the API', async () => {
		const starts = platform.findBridgeStarts(bridgeId).length;
		const servedAtFirst = await isFileAskedFor();

		const printed = await platform.runCli([
			'bridges',
			'set-file-urls',
			bridgeId,
			'--enabled',
			'false'
		]);
		const servedOff = await isFileAskedFor();
		const same = await putFileUrls(bridgeId, { enabled: false });
		const startsOff = platform.findBridgeStarts(bridgeId).length;
		const on = await putFileUrls(bridgeId, { enabled: true });
		const servedOnAgain = await isFileAskedFor();

		expect(JSON.parse(printed)).toMatchObject({
			id: bridgeId,
			running: true,
			fileUrlsEnabled: false
		});
		expect(same.status).toBe(200);
		expect(same.body).toMatchObject({ fileUrlsEnabled: false, running: true });
		expect(startsOff).toBe(starts + 1);
		expect(on.status).toBe(200);
		expect(on.body).toMatchObject({ fileUrlsEnabled: true, running: true });
		expect(platform.findBridgeStarts(bridgeId)).toHaveLength(starts + 2);
		expect([servedAtFirst, servedOff, servedOnAgain]).toEqual([true, false, true]);
	}, 300_000);

	it('for a bridge that waits for its home tenant, and starts nothing', async () => {
		const changed = await putFileUrls(waitingId, { enabled: false });

		expect(changed.status).toBe(200);
		expect(changed.body).toMatchObject({ state: WAITING, running: false, fileUrlsEnabled: false });
		expect(await readBridge(waitingId)).toMatchObject({ fileUrlsEnabled: false });
		expect(platform.findBridgeStarts(waitingId)).toEqual([]);
	});

	it('and by no request that is not one, nor of an unknown bridge', async () => {
		const answers = [
			await putFileUrls(bridgeId, { enabled: 'false' }),
			await putFileUrls(bridgeId, {}),
			await putFileUrls(bridgeId, { enabled: false, language: 'fr' }),
			await putFileUrls(UNKNOWN_BRIDGE, { enabled: false })
		];
		const mistyped = await platform.runCliToItsEnd([
			'bridges',
			'set-file-urls',
			bridgeId,
			'--enabled',
			'no'
		]);

		expect(answers.map(({ status }) => status)).toEqual([400, 400, 400, 404]);
		expect(mistyped.exitCode).toBe(1);
		expect(mistyped.stderr.join('\n')).toMatch(/usage: platform bridges list/);
		expect(await readBridge(bridgeId)).toMatchObject({ fileUrlsEnabled: true, running: true });
	});

	it('and the trace tells of each change', async () => {
		const answer = await platform.callApi('GET', '/trace?limit=200');

		const records = (answer.body as { records: TraceRecord[] }).records.filter(
			({ action }) => action === 'file-urls.set'
		);
		expect(records.map(({ outcome }) => outcome).sort()).toEqual(
			['done', 'done', 'done', 'done', 'invalid', 'invalid', 'invalid', 'not found'].sort()
		);
		expect(
			records
				.filter(({ targets }) => targets.some(({ change }) => change === 'changed'))
				.map(({ targets }) => targets)
		).toEqual([
			[{ kind: 'bridge', id: waitingId, change: 'changed' }],
			[{ kind: 'bridge', id: bridgeId, change: 'changed' }],
			[{ kind: 'bridge', id: bridgeId, change: 'changed' }]
		]);
	});
});
