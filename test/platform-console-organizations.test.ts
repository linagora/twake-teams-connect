import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { makeConsoleClient, type ConsoleSession } from './harness/console-client.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeSso, type FakePerson, type FakeSso } from './harness/fake-sso.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	CHART_VERSION,
	createPlatformBridge,
	hideRegistrationTokens
} from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { startOrganizationSynapse, type OrganizationSynapse } from './harness/synapse.js';
import { makeTestTeams, toTenantSetting } from './harness/teams.js';

const ADMIN: FakePerson = { email: 'ada.admin@example.test', name: 'Ada Admin' };
const OTHER: FakePerson = { email: 'olive.other@example.test', name: 'Olive Other' };

const teams = makeTestTeams(['ana']);
const TENANTS = { home: toTenantSetting(teams.home), partners: [toTenantSetting(teams.partner)] };

// What the platform proposes for an organization's bridge, from its settings: the homeserver is the
// fake's, whose answer does not depend on the path it is under.
const HOMESERVER_PATTERN = '/{domain}/{organization}';
const TWAKE_CHAT_PATTERN = 'https://{organization}.chat.example.test';

describe("the console's organizations", () => {
	let sso: FakeSso;
	let homeserver: FakeHomeserver;
	let synapse: OrganizationSynapse;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let admin: ConsoleSession;
	let outsider: ConsoleSession;
	let client: ReturnType<typeof makeConsoleClient>;

	beforeAll(async () => {
		sso = await startFakeSso();
		homeserver = await startFakeHomeserver();
		synapse = await startOrganizationSynapse();
		workplace = await startFakeWorkplace(
			new Map([
				['org-central', { chartVersion: CHART_VERSION, domain: 'central.example.test' }],
				['org-north', { chartVersion: CHART_VERSION, domain: 'north.example.test' }],
				['org-west', { chartVersion: CHART_VERSION, domain: 'west.example.test', synapse }],
				[
					'org-south',
					{
						chartVersion: CHART_VERSION,
						domain: 'south.example.test',
						status: 'failed',
						suspended: true
					}
				],
				[
					'org-east',
					{ chartVersion: CHART_VERSION, domain: 'east.example.test', status: 'verifying' }
				]
			])
		);
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADMIN.email] },
			settings: {
				ORGANIZATIONS_HOMESERVER_URL_PATTERN: `${homeserver.url}${HOMESERVER_PATTERN}`,
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: TWAKE_CHAT_PATTERN
			}
		});
		client = makeConsoleClient(platform, sso);
		admin = client.signIn(ADMIN);
		outsider = client.signIn(OTHER);
	}, 300_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await synapse?.remove();
		await homeserver?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('lists the organizations the control plane deploys, with their domain and deployment, and the values a bridge is proposed with', async () => {
		const answer = await admin.call('GET', '/organizations');

		expect(answer.status).toBe(200);
		expect(answer.body).toEqual({
			organizations: [
				{
					id: 'org-central',
					domain: 'central.example.test',
					deployment: { status: 'succeeded', step: 'record-new-version', suspended: false },
					bridge: null,
					proposal: {
						serverName: 'central.example.test',
						homeserverUrl: `${homeserver.url}/central.example.test/org-central`,
						twakeChatUrl: 'https://org-central.chat.example.test'
					}
				},
				{
					id: 'org-east',
					domain: 'east.example.test',
					deployment: { status: 'verifying', step: 'verify-upgrade', suspended: false },
					bridge: null,
					proposal: {
						serverName: 'east.example.test',
						homeserverUrl: `${homeserver.url}/east.example.test/org-east`,
						twakeChatUrl: 'https://org-east.chat.example.test'
					}
				},
				{
					id: 'org-north',
					domain: 'north.example.test',
					deployment: { status: 'succeeded', step: 'record-new-version', suspended: false },
					bridge: null,
					proposal: {
						serverName: 'north.example.test',
						homeserverUrl: `${homeserver.url}/north.example.test/org-north`,
						twakeChatUrl: 'https://org-north.chat.example.test'
					}
				},
				{
					id: 'org-south',
					domain: 'south.example.test',
					deployment: { status: 'failed', step: 'verify-upgrade', suspended: true },
					bridge: null,
					proposal: {
						serverName: 'south.example.test',
						homeserverUrl: `${homeserver.url}/south.example.test/org-south`,
						twakeChatUrl: 'https://org-south.chat.example.test'
					}
				},
				{
					id: 'org-west',
					domain: 'west.example.test',
					deployment: { status: 'succeeded', step: 'record-new-version', suspended: false },
					bridge: null,
					proposal: {
						serverName: 'west.example.test',
						homeserverUrl: `${homeserver.url}/west.example.test/org-west`,
						twakeChatUrl: 'https://org-west.chat.example.test'
					}
				}
			]
		});
		expect(answer.headers.get('cache-control')).toBe('no-store');
	});

	it('answers a platform admin alone', async () => {
		const withoutToken = await client.callWithoutToken('GET', '/organizations');
		const withoutRole = await outsider.call('GET', '/organizations');

		expect(withoutToken.status).toBe(401);
		expect(withoutRole.status).toBe(403);
		expect(withoutRole.body).toEqual({ error: 'forbidden' });
	});

	it('joins each organization with its bridge, whatever it is in, and tells a bridge of an organization the control plane no longer deploys', async () => {
		const request = (organizationId: string, serverName: string, homeserverUrl: string) => ({
			organizationId,
			serverName,
			homeserverUrl,
			twakeChatUrl: 'https://chat.example.test'
		});
		// A bridge without tenants waits for its home tenant; one of an organization the control plane
		// does not list; one whose creation stops at its registration, as the control plane holds the
		// organization's deployment failed; and one that runs.
		const waiting = await platform.callApi(
			'POST',
			'/bridges',
			request('org-north', 'north.example.test', homeserver.url)
		);
		const orphan = await platform.callApi(
			'POST',
			'/bridges',
			request('org-gone', 'gone.example.test', homeserver.url)
		);
		const failed = await platform.callApi('POST', '/bridges', {
			...request('org-south', 'south.example.test', homeserver.url),
			tenants: TENANTS
		});
		const running = await createPlatformBridge(platform, 'org-west', synapse, teams);
		const failedId = (failed.body as { bridge: { id: string } }).bridge.id;
		hideRegistrationTokens(platform, workplace, running.id);
		expect([waiting.status, orphan.status, failed.status]).toEqual([201, 201, 502]);
		expect(workplace.listSecretNames().filter((name) => name.includes(failedId))).toEqual([]);

		const answer = await admin.call('GET', '/organizations');

		const bridgeOf = (answered: { body: unknown }): { id: string } =>
			answered.body as { id: string };
		expect(answer.status).toBe(200);
		expect(answer.body).toEqual({
			organizations: [
				expect.objectContaining({ id: 'org-central', bridge: null }),
				expect.objectContaining({ id: 'org-east', bridge: null }),
				// Ordered by domain, which a bridge's server name stands in for.
				{
					id: 'org-gone',
					domain: null,
					deployment: null,
					bridge: {
						id: bridgeOf(orphan).id,
						serverName: 'gone.example.test',
						homeserverUrl: homeserver.url,
						twakeChatUrl: 'https://chat.example.test',
						state: 'waiting for its home tenant',
						failedStep: null,
						exitsInRow: 0,
						links: null
					},
					proposal: null
				},
				{
					id: 'org-north',
					domain: 'north.example.test',
					deployment: { status: 'succeeded', step: 'record-new-version', suspended: false },
					bridge: {
						id: bridgeOf(waiting).id,
						serverName: 'north.example.test',
						homeserverUrl: homeserver.url,
						twakeChatUrl: 'https://chat.example.test',
						state: 'waiting for its home tenant',
						failedStep: null,
						exitsInRow: 0,
						links: null
					},
					proposal: null
				},
				{
					id: 'org-south',
					domain: 'south.example.test',
					deployment: { status: 'failed', step: 'verify-upgrade', suspended: true },
					bridge: {
						id: failedId,
						serverName: 'south.example.test',
						homeserverUrl: homeserver.url,
						twakeChatUrl: 'https://chat.example.test',
						state: 'creating',
						failedStep: 'registrations',
						exitsInRow: 0,
						links: null
					},
					// A creation that did not end is asked again with the values it was asked with.
					proposal: {
						serverName: 'south.example.test',
						homeserverUrl: homeserver.url,
						twakeChatUrl: 'https://chat.example.test'
					}
				},
				{
					id: 'org-west',
					domain: 'west.example.test',
					deployment: { status: 'succeeded', step: 'record-new-version', suspended: false },
					bridge: {
						id: running.id,
						serverName: 'localhost',
						homeserverUrl: synapse.url,
						twakeChatUrl: teams.twakeChatUrl,
						state: 'running',
						failedStep: null,
						exitsInRow: 0,
						links: 0
					},
					proposal: null
				}
			]
		});
	}, 300_000);

	describe('creating the bridge of an organization', () => {
		const makeValues = (homeserverUrl: string) => ({
			serverName: 'east.example.test',
			homeserverUrl,
			twakeChatUrl: 'https://chat.east.example.test'
		});
		const listBridgeIds = async (): Promise<string[]> =>
			(
				(await platform.callApi('GET', '/bridges')).body as {
					bridges: { id: string }[];
				}
			).bridges.map(({ id }) => id);
		// The latest record of the trace, which the admin API reads.
		const readLastRecord = async (): Promise<unknown> =>
			((await platform.callApi('GET', '/trace?limit=1')).body as { records: unknown[] }).records[0];

		it.each([
			{
				answer: 'does not answer',
				prepare: async () => {
					const gone = await startFakeHomeserver();
					const { url } = gone;
					await gone.close();
					return url;
				},
				reason: 'The homeserver did not answer (ECONNREFUSED)'
			},
			{
				answer: 'answers an error',
				prepare: () => {
					homeserver.answerWith({ status: 503 });
					return Promise.resolve(homeserver.url);
				},
				reason: 'The homeserver answered 503 to its list of versions'
			},
			{
				answer: 'is no homeserver',
				prepare: () => {
					homeserver.answerWith('not a homeserver');
					return Promise.resolve(homeserver.url);
				},
				reason: "The homeserver's answer to its list of versions is not one"
			}
		])(
			'stops a creation whose homeserver $answer, with its reason and before any step',
			async ({ prepare, reason }) => {
				const homeserverUrl = await prepare();
				const before = await listBridgeIds();

				const answer = await admin.call(
					'POST',
					'/organizations/org-east/bridge',
					makeValues(homeserverUrl)
				);

				homeserver.answerWith('versions');
				expect(answer.status).toBe(502);
				expect(answer.body).toEqual({ error: 'failed', step: 'homeserver', reason });
				// No bridge, so no database, role or registration, as no step ran.
				expect(await listBridgeIds()).toEqual(before);
				expect(await readLastRecord()).toMatchObject({
					author: { kind: 'person', subject: ADMIN.email, email: ADMIN.email },
					organizationId: 'org-east',
					action: 'bridge.create',
					targets: [],
					outcome: 'failed',
					step: 'homeserver',
					reason
				});
			}
		);

		it('creates the bridge of the organization the platform admin picks, with the values they correct, so that it waits for its home tenant', async () => {
			const corrected = `${homeserver.url}/corrected`;
			const asked = homeserver.requests.length;
			const updates = workplace.updates.length;

			const answer = await admin.call(
				'POST',
				'/organizations/org-east/bridge',
				makeValues(corrected)
			);

			expect(answer.status).toBe(201);
			const { bridge } = answer.body as { bridge: { id: string } };
			expect(answer.body).toEqual({
				bridge: {
					id: expect.stringMatching(/^[0-9a-f]{12}$/),
					serverName: 'east.example.test',
					homeserverUrl: corrected,
					twakeChatUrl: 'https://chat.east.example.test',
					state: 'waiting for its home tenant',
					failedStep: null,
					exitsInRow: 0,
					links: null
				}
			});
			// The homeserver was asked for its versions once, first, with no credential.
			expect(homeserver.requests.slice(asked)).toEqual([
				{ path: '/corrected/_matrix/client/versions', authorization: null }
			]);
			// The platform made the bridge's database and nothing else: it registers nowhere and runs no
			// process until its home tenant comes.
			expect(await platform.databaseExists(`teamsconnect_${bridge.id}`)).toBe(true);
			expect(workplace.updates).toHaveLength(updates);
			expect(workplace.listSecretNames().filter((name) => name.includes(bridge.id))).toEqual([]);
			expect(platform.findBridgeStarts(bridge.id)).toEqual([]);
			expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
				organizationId: 'org-east',
				state: 'waiting for its home tenant',
				tenants: { partners: [] }
			});
			// The trace names the person the SSO vouched for, and what they created.
			expect(await readLastRecord()).toMatchObject({
				author: { kind: 'person', subject: ADMIN.email, email: ADMIN.email },
				organizationId: 'org-east',
				action: 'bridge.create',
				targets: [{ kind: 'bridge', id: bridge.id, change: 'added' }],
				outcome: 'done',
				step: null,
				reason: null
			});
			expect(
				(
					(await admin.call('GET', '/organizations')).body as {
						organizations: { id: string; bridge: { id: string } | null }[];
					}
				).organizations.find(({ id }) => id === 'org-east')?.bridge?.id
			).toBe(bridge.id);
		});

		it('creates the bridge in the language the platform admin chooses, which a creation asked again does not change', async () => {
			const asked = { ...makeValues(homeserver.url), serverName: 'central.example.test' };

			const created = await admin.call('POST', '/organizations/org-central/bridge', {
				...asked,
				language: 'de'
			});
			const again = await admin.call('POST', '/organizations/org-central/bridge', {
				...asked,
				language: 'vi'
			});

			expect(created.status).toBe(201);
			const { bridge } = created.body as { bridge: { id: string } };
			expect(again).toMatchObject({
				status: 409,
				body: { error: 'exists', bridge: { id: bridge.id } }
			});
			// The console's views do not tell the language: the admin API's do.
			expect((await platform.callApi('GET', `/bridges/${bridge.id}`)).body).toMatchObject({
				organizationId: 'org-central',
				state: 'waiting for its home tenant',
				language: 'de'
			});
		});

		it('answers a creation of an organization that has its bridge already with the bridge, and records the attempt', async () => {
			const answer = await admin.call(
				'POST',
				'/organizations/org-east/bridge',
				makeValues(homeserver.url)
			);

			expect(answer.status).toBe(409);
			expect(answer.body).toMatchObject({
				error: 'exists',
				bridge: { state: 'waiting for its home tenant' }
			});
			expect(await readLastRecord()).toMatchObject({
				author: { kind: 'person', email: ADMIN.email },
				organizationId: 'org-east',
				action: 'bridge.create',
				outcome: 'exists'
			});
		});

		it('refuses values that are not a creation, and an organization the control plane does not deploy, and records the attempts, those that say the same once', async () => {
			const before = await listBridgeIds();

			const withUnknownKey = await admin.call('POST', '/organizations/org-south/bridge', {
				...makeValues(homeserver.url),
				tenants: TENANTS
			});
			const withoutAddress = await admin.call('POST', '/organizations/org-south/bridge', {
				serverName: 'south.example.test',
				homeserverUrl: 'not an address',
				twakeChatUrl: 'https://chat.south.example.test'
			});
			const ofNoOrganization = await admin.call(
				'POST',
				'/organizations/Not_An_Id/bridge',
				makeValues(homeserver.url)
			);
			const notDeployed = await admin.call(
				'POST',
				'/organizations/org-nowhere/bridge',
				makeValues(homeserver.url)
			);

			expect(withUnknownKey).toMatchObject({
				status: 400,
				body: { error: 'invalid', issues: [{ path: '', message: 'Unrecognized key: "tenants"' }] }
			});
			expect(withoutAddress).toMatchObject({
				status: 400,
				body: {
					error: 'invalid',
					issues: [{ path: 'homeserverUrl', message: 'Not an http(s) URL' }]
				}
			});
			expect(ofNoOrganization).toMatchObject({ status: 400, body: { error: 'invalid' } });
			expect(notDeployed).toMatchObject({ status: 404, body: { error: 'not found' } });
			expect(await listBridgeIds()).toEqual(before);
			const records = (
				(await platform.callApi('GET', '/trace?limit=3')).body as {
					records: { author: { kind: string }; organizationId: string | null; outcome: string }[];
				}
			).records;
			// Newest first. The two refusals for Org South say the same to the trace, which holds one.
			expect(records.map(({ organizationId, outcome }) => [organizationId, outcome])).toEqual([
				['org-nowhere', 'not found'],
				[null, 'invalid'],
				['org-south', 'invalid']
			]);
			expect(records.map(({ author }) => author.kind)).toEqual(['person', 'person', 'person']);
		});

		it('leaves a person who is no platform admin without a creation and without a record', async () => {
			const before = await readLastRecord();

			const answer = await outsider.call(
				'POST',
				'/organizations/org-south/bridge',
				makeValues(homeserver.url)
			);

			expect(answer).toMatchObject({ status: 403, body: { error: 'forbidden' } });
			expect(await readLastRecord()).toEqual(before);
		});

		it('asks again for a creation that stopped, and keeps the tenants the bridge holds', async () => {
			// The admin API made this bridge with tenants and stopped at its registration, as the control
			// plane holds the organization's deployment failed.
			const listed = (await admin.call('GET', '/organizations')).body as {
				organizations: { id: string; bridge: { id: string } | null }[];
			};
			const bridgeId = listed.organizations.find(({ id }) => id === 'org-south')?.bridge?.id ?? '';
			expect(bridgeId).not.toBe('');

			const answer = await admin.call('POST', '/organizations/org-south/bridge', {
				serverName: 'south.example.test',
				homeserverUrl: homeserver.url,
				twakeChatUrl: 'https://chat.example.test'
			});

			// The registration stops again, and the console, which gives no tenants, has not taken the
			// bridge's away.
			expect(answer).toMatchObject({
				status: 502,
				body: {
					error: 'failed',
					step: 'registrations',
					bridge: { id: bridgeId, state: 'creating' }
				}
			});
			expect((await platform.callApi('GET', `/bridges/${bridgeId}`)).body).toMatchObject({
				tenants: TENANTS
			});
		});
	});
});

// A platform that cannot do what a creation needs shows why, and a platform whose environment names
// no pattern proposes nothing the platform admin has to correct.
describe("the console's organizations on a platform that is short of something", () => {
	let sso: FakeSso;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let withoutDatabaseAdmin: RunningPlatform;
	let withoutControlPlane: RunningPlatform;

	const signInTo = (platform: RunningPlatform): ConsoleSession =>
		makeConsoleClient(platform, sso).signIn(ADMIN);
	const readLastRecord = async (platform: RunningPlatform): Promise<unknown> =>
		((await platform.callApi('GET', '/trace?limit=1')).body as { records: unknown[] }).records[0];
	const values = () => ({
		serverName: 'solo.example.test',
		homeserverUrl: homeserver.url,
		twakeChatUrl: 'https://chat.solo.example.test'
	});

	beforeAll(async () => {
		sso = await startFakeSso();
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([['org-solo', { chartVersion: CHART_VERSION, domain: 'solo.example.test' }]])
		);
		// The Postgres role that creates each bridge's database is refused, as after its password
		// changed.
		const refusedAdmin = new URL(inject('postgresAdminUrl'));
		refusedAdmin.password = 'not-the-password';
		withoutDatabaseAdmin = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADMIN.email] },
			settings: { PLATFORM_DATABASE_ADMIN_URL: refusedAdmin.toString() }
		});
		withoutControlPlane = await startPlatform(inject('postgresAdminUrl'), workplace, {
			console: { sso, platformAdmins: [ADMIN.email] },
			settings: { CONTROL_PLANE_URL: 'http://127.0.0.1:9/api/v1/deployments' }
		});
	}, 300_000);

	afterEach(() => {
		expect(withoutDatabaseAdmin.findLogViolations()).toEqual([]);
		expect(withoutControlPlane.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = [
			...((await withoutDatabaseAdmin?.stop()) ?? []),
			...((await withoutControlPlane?.stop()) ?? [])
		];
		await workplace?.close();
		await homeserver?.close();
		await sso?.close();
		expect(failures).toEqual([]);
	});

	it('proposes no address that its environment names no pattern for', async () => {
		const answer = await signInTo(withoutDatabaseAdmin).call('GET', '/organizations');

		expect(answer.status).toBe(200);
		expect(answer.body).toMatchObject({
			organizations: [
				{
					id: 'org-solo',
					proposal: { serverName: 'solo.example.test', homeserverUrl: '', twakeChatUrl: '' }
				}
			]
		});
	});

	it('shows the step a creation failed at and why, and the bridge it left to create again', async () => {
		const admin = signInTo(withoutDatabaseAdmin);

		const answer = await admin.call('POST', '/organizations/org-solo/bridge', values());

		expect(answer.status).toBe(502);
		expect(answer.body).toEqual({
			error: 'failed',
			step: 'database',
			reason: 'Failed with the code 28P01',
			bridge: {
				id: expect.stringMatching(/^[0-9a-f]{12}$/),
				serverName: 'solo.example.test',
				homeserverUrl: homeserver.url,
				twakeChatUrl: 'https://chat.solo.example.test',
				state: 'creating',
				failedStep: 'database',
				exitsInRow: 0,
				links: null
			}
		});
		expect(await readLastRecord(withoutDatabaseAdmin)).toMatchObject({
			author: { kind: 'person', email: ADMIN.email },
			organizationId: 'org-solo',
			outcome: 'failed',
			step: 'database',
			reason: 'Failed with the code 28P01'
		});
		const listed = await admin.call('GET', '/organizations');
		expect(listed.body).toMatchObject({
			organizations: [
				{
					id: 'org-solo',
					bridge: { state: 'creating', failedStep: 'database' },
					proposal: { serverName: 'solo.example.test', homeserverUrl: homeserver.url }
				}
			]
		});
	});

	it('says so when the control plane does not answer, and creates nothing', async () => {
		const admin = signInTo(withoutControlPlane);

		const listed = await admin.call('GET', '/organizations');
		const created = await admin.call('POST', '/organizations/org-solo/bridge', values());

		expect(listed).toMatchObject({ status: 502, body: { error: 'control plane unavailable' } });
		expect(created).toMatchObject({
			status: 502,
			body: {
				error: 'failed',
				step: 'control plane',
				reason: 'The control plane did not answer'
			}
		});
		expect(created.body).not.toHaveProperty('bridge');
		expect(await readLastRecord(withoutControlPlane)).toMatchObject({
			author: { kind: 'person', email: ADMIN.email },
			organizationId: 'org-solo',
			outcome: 'failed',
			step: 'control plane'
		});
	});
});
