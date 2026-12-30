import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { signAgreement } from './harness/agreements.js';
import { makeOnboardingSettings } from './harness/certificates.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { saveOnlineAgreement, saveTenantSetup } from './harness/postgres.js';
import { AGREEMENT_TEXTS, AGREEMENT_VERSION } from '../src/platform/agreement/text.js';

// The agreement of an organization as the platform keeps it, and as LINAGORA's people record it from the
// command line where it was signed on paper (#578). What Twake Pro shows and accepts is in
// platform-applications-changes.test.ts.
const CONNECTED = 'org-agreement-connected';
const WAITING = 'org-agreement-waiting';
const HOME = { id: randomUUID(), name: 'Contoso Home', emailDomains: ['contoso.test'] };
const SET_UP = { id: randomUUID(), name: 'Fabrikam Partners', emailDomains: ['fabrikam.test'] };
const TO_ACCEPT = { state: 'to accept', version: AGREEMENT_VERSION, texts: AGREEMENT_TEXTS };
const ON_PAPER = {
	state: 'accepted',
	acceptedAt: '2026-12-01T12:00:00.000Z',
	acceptedBy: 'Olivia Martin',
	position: 'Chief Information Officer',
	version: null,
	language: null,
	text: null
};

describe('the agreement of an organization', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let connectedId = '';
	let waitingId = '';

	const createBridge = async (organizationId: string, tenants?: object): Promise<string> => {
		const serverName = `${organizationId}.example.com`;
		const created = await platform.callApi('POST', '/bridges', {
			organizationId,
			serverName,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${serverName}`,
			...(tenants === undefined ? {} : { tenants })
		});
		if (created.status !== 201) throw new Error(`The creation answered ${String(created.status)}`);
		return (created.body as { id: string }).id;
	};
	const ask = (bridgeId: string, body: object) =>
		platform.callApi('POST', `/bridges/${bridgeId}/connections`, body);
	const read = async (bridgeId: string): Promise<unknown> =>
		(await platform.callApi('GET', `/bridges/${bridgeId}/agreement`)).body;
	// The outcomes that the trace holds of an organization's agreement, the oldest first.
	const readOutcomes = async (organization: string): Promise<string[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${organization}&limit=200`);
		return (page.body as { records: { action: string; outcome: string }[] }).records
			.filter(({ action }) => action === 'agreement.accept')
			.map(({ outcome }) => outcome)
			.toReversed();
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map(
				[CONNECTED, WAITING].map((organization) => [
					organization,
					{ chartVersion: CHART_VERSION, domain: `${organization}.example.com` }
				])
			)
		);
		// The platform knows an onboarding app, without which no update URL is given.
		const onboarding = makeOnboardingSettings();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: onboarding.settings
		});
		platform.logGuard.addCanary(onboarding.keyCanary);
		platform.logGuard.addCanary(ON_PAPER.position);
		connectedId = await createBridge(CONNECTED, { home: HOME, partners: [SET_UP] });
		await saveTenantSetup(platform.databaseUrl, connectedId, SET_UP.id, {
			state: 'done',
			failedStep: null
		});
		waitingId = await createBridge(WAITING);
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

	it('is needed for a connection URL, whichever tenant it is for, and not for the update URL of a tenant that is connected', async () => {
		expect(await read(connectedId)).toEqual(TO_ACCEPT);

		for (const [bridgeId, role] of [
			[connectedId, 'partner'],
			[waitingId, 'home']
		] as const) {
			expect(await ask(bridgeId, { role })).toEqual({
				status: 409,
				body: { error: 'agreement required' }
			});
		}

		const update = await ask(connectedId, { tenantId: SET_UP.id });
		expect(update.status).toBe(201);
		platform.logGuard.addCanary((update.body as { url: string }).url.split('/').at(-1) ?? '');
	});

	it('is not recorded without the name and the position of who signed it and a day that has come', async () => {
		const signed = {
			signatory: 'Olivia Martin',
			position: 'Chief Information Officer',
			signedOn: '2026-12-01'
		};
		const refused = [
			{ ...signed, signatory: ' ' },
			{ ...signed, position: '' },
			{ ...signed, signedOn: '01/12/2026' },
			{ ...signed, signedOn: '2026-02-30' },
			{ ...signed, signedOn: '2999-12-31' },
			{ ...signed, version: AGREEMENT_VERSION }
		];

		for (const body of refused) {
			const answer = await platform.callApi('POST', `/bridges/${connectedId}/agreement`, body);
			expect(answer).toMatchObject({ status: 400, body: { error: 'invalid' } });
		}

		expect(await read(connectedId)).toEqual(TO_ACCEPT);
		expect(await readOutcomes(CONNECTED)).toEqual(refused.map(() => 'invalid'));
	});

	it('is recorded once from the command line where it was signed on paper, and tenants may connect', async () => {
		const record = [
			'bridges',
			'record-agreement',
			connectedId,
			'--signatory',
			'Olivia Martin',
			'--position',
			'Chief Information Officer',
			'--signed-on',
			'2026-12-01'
		];

		expect(JSON.parse(await platform.runCli(record))).toEqual(ON_PAPER);
		const again = await platform.runCliToItsEnd(record);

		expect(again.exitCode).toBe(1);
		expect(JSON.parse(await platform.runCli(['bridges', 'agreement', connectedId]))).toEqual(
			ON_PAPER
		);
		const asked = await ask(connectedId, { role: 'partner' });
		expect(asked.status).toBe(201);
		platform.logGuard.addCanary((asked.body as { url: string }).url.split('/').at(-1) ?? '');
		expect((await readOutcomes(CONNECTED)).slice(-2)).toEqual(['done', 'exists']);
	});

	it('keeps the words that were accepted when the platform has others', async () => {
		const earlier = {
			title: 'An earlier title',
			commitment: 'An earlier commitment',
			articles: [{ title: 'Purpose', text: 'An earlier article' }],
			confirmations: { read: 'Read earlier', authority: 'Committed earlier' }
		};
		await saveOnlineAgreement(platform.databaseUrl, waitingId, {
			version: '2026-01-01',
			text: earlier,
			email: 'owner@waiting.example.com'
		});

		expect(await read(waitingId)).toEqual({
			state: 'accepted',
			acceptedAt: '2026-01-02T09:00:00.000Z',
			acceptedBy: 'owner@waiting.example.com',
			position: 'Head of IT',
			version: '2026-01-01',
			language: 'en',
			text: earlier
		});
		const asked = await ask(waitingId, { role: 'home' });
		expect(asked.status).toBe(201);
		platform.logGuard.addCanary((asked.body as { url: string }).url.split('/').at(-1) ?? '');
	});

	it('stays when its bridge is deleted, and is asked for again for the next bridge of the organization', async () => {
		const before = await read(waitingId);
		expect((await platform.callApi('DELETE', `/bridges/${waitingId}`)).status).toBe(200);

		const next = await createBridge(WAITING);

		expect(await read(waitingId)).toEqual(before);
		expect(await read(next)).toEqual(TO_ACCEPT);
		await expect(signAgreement(platform, waitingId)).rejects.toThrow('404');
	});
});
