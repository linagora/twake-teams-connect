import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { signAgreement } from './harness/agreements.js';
import { callApplication, type ApplicationAnswer } from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { makeOnboardingSettings } from './harness/certificates.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization,
	type FakeUser
} from './harness/fake-ldap-rest.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import {
	clearLinkPeriods,
	formatMonthAfter,
	formatMonthBefore,
	makeTestMonths,
	saveCopiedLinkPeriods
} from './harness/link-periods.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	COMMAND_LINE_AUTHOR,
	makeApplicationAuthor,
	makeConsoleAuthor,
	saveTraceRecords
} from './harness/trace-records.js';
import {
	failConnection,
	saveAssignedAccount,
	saveBridgeLink,
	saveTenantSetup,
	setBridgeState
} from './harness/postgres.js';
import {
	expectSample,
	listComparedSamplesOf,
	listSamplesOf,
	type AnswerMasks
} from './harness/samples.js';
import {
	callApplicationFile,
	expectFileSample,
	listComparedFileSamples,
	listFileSamples,
	readFileText
} from './harness/statement-files.js';

// What the two applications read of the platform, each answer held to its sample in the docs
// (docs/applications-api-samples/): a screen's own tests take these samples as the platform's
// answers, so that an answer that changes here changes there in the same pull request. The platform
// runs without the console: there is no single sign-on in this suite.
const APP_ID = '7b1e3f9a-5c2d-4e86-a0b4-3d9f6c8e1a57';
const DASHBOARD_TOKEN = makeToken();
const TWAKE_PRO_TOKEN = makeToken();

const ACME_HOME = {
	id: '6f2a1c64-0b5e-4a7d-9d41-1f3c8e5a7b20',
	name: 'Acme Industries',
	emailDomains: ['acme.example.com']
};
const STARK = {
	id: 'b83d5e07-92c1-4f6a-8a3e-5d7c1e9f0a42',
	name: 'Stark Partners',
	emailDomains: ['stark.example.com']
};
const INITECH_HOME = {
	id: '2d9c7a41-e3b8-4c05-b6f2-8a1d4e7c9b36',
	name: 'Initech',
	emailDomains: ['initech.example.com']
};

// What the platform makes when it is asked, which a sample holds as a constant.
const SAMPLE_BRIDGE_IDS = {
	acme: '5d2f8a1c9e47',
	globex: 'a3c91e07b5d2',
	hooli: '3e7a9c15d048',
	initech: 'f08b4d6a2c13',
	soylent: 'c4d2e8f1a690'
} as const;
const SAMPLE_ACME_HOMESERVER = 'http://chat-org-acme-twake-synapse.saas-a.svc:8008';
const SAMPLE_CONNECTION_IDS = {
	acme: '0b5c7e92-3d14-4a68-b9f1-6e8a2c4d7f03',
	acmeFailed: '7c1d9e45-8a2b-4f36-a0d7-3b5e1f9c6a82',
	acmeUpdate: '9e4b6a18-5c3d-4f72-b0a9-2d8e1c7f5b36',
	globex: '4a8f2c61-d9e3-4b07-85a1-0c7e3d6b9f24'
} as const;
const SAMPLE_INSTANTS = {
	createdAt: '2026-12-14T09:30:00.000Z',
	expiresAt: '2026-12-21T09:30:00.000Z'
};
const CONSENT_REFUSED_AT = new Date('2026-12-15T10:12:00.000Z');
const BROKEN_AT = new Date('2026-12-18T16:45:00.000Z');

function makeUser(
	uid: string,
	displayName: string,
	role: FakeUser['role'],
	options: { readonly disabled?: boolean; readonly domain?: string } = {}
): FakeUser {
	return {
		uid,
		displayName,
		mail: `${uid}@${options.domain ?? 'acme.example.com'}`,
		role,
		...(options.disabled === true ? { disabled: true } : {})
	};
}
function makeOrganization(id: string, name: string, owner: FakeUser): FakeOrganization {
	return { id, name, domain: `${id}.example.com`, users: [owner] };
}

// Each organization has an owner of its own, who is the person Twake Pro names for it.
const OWNERS = {
	acme: 'olga@acme.example.com',
	globex: 'gus@globex.example.com',
	hooli: 'harriet@hooli.example.com',
	initech: 'ian@initech.example.com',
	umbrella: 'uma@umbrella.example.com'
} as const;
// An organization for each kind of bridge that the two applications read, and what its sample is
// called: the Twake dashboard reads one more, whose bridge the control plane no longer deploys.
const ORGANIZATIONS = [
	{ organization: 'acme', sample: 'running' },
	{ organization: 'globex', sample: 'waiting' },
	{ organization: 'initech', sample: 'failed' },
	{ organization: 'hooli', sample: 'deleting' },
	{ organization: 'umbrella', sample: 'without-bridge' }
] as const;
const DIRECTORY: readonly FakeOrganization[] = [
	{
		id: 'acme',
		name: 'Acme Industries',
		domain: 'acme.example.com',
		users: [
			makeUser('adam', 'Adam Admin', 'admin'),
			makeUser('dana', 'Dana Disabled', 'member', { disabled: true }),
			makeUser('mia', 'Mia Member', 'member'),
			makeUser('moe', 'Moe Moderator', 'moderator'),
			makeUser('olga', 'Olga Owner', 'owner'),
			makeUser('rob', 'Rob Brown', 'member')
		]
	},
	makeOrganization(
		'globex',
		'Globex Corporation',
		makeUser('gus', 'Gus Owner', 'owner', { domain: 'globex.example.com' })
	),
	makeOrganization(
		'hooli',
		'Hooli',
		makeUser('harriet', 'Harriet Owner', 'owner', { domain: 'hooli.example.com' })
	),
	makeOrganization(
		'initech',
		'Initech',
		makeUser('ian', 'Ian Owner', 'owner', { domain: 'initech.example.com' })
	),
	makeOrganization(
		'umbrella',
		'Umbrella Corporation',
		makeUser('uma', 'Uma Owner', 'owner', { domain: 'umbrella.example.com' })
	)
];

// The statements are read on the platform's own clock: this month and the one before, which a
// sample holds as the constants 2026-12 and 2026-11.
const months = makeTestMonths();
const sampleMonths = new Map([
	[months.current, '2026-12'],
	[months.previous, '2026-11']
]);

describe('what Twake Pro and the Twake dashboard read of the platform', () => {
	let directory: FakeLdapRest;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	let masks: AnswerMasks;
	let monthMasks: AnswerMasks;
	let closedWorkplace = false;

	const callDashboard = (path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/dashboard${path}`, { token: DASHBOARD_TOKEN });
	const callTwakePro = (actor: string, path: string): Promise<ApplicationAnswer> =>
		callApplication(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			actor: encodeURIComponent(actor)
		});
	const createBridge = async (body: Record<string, unknown>, status: number): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', body);
		expect(answer.status).toBe(status);
		const created = answer.body as { id?: string; bridge?: { id: string } };
		const id = created.id ?? created.bridge?.id;
		if (id === undefined) throw new Error('The platform told no id for the bridge');
		return id;
	};
	// A connection URL, for a role, with the people it gives access to, if it names any, or an update URL,
	// for a connected tenant.
	const askConnection = async (
		bridgeId: string,
		request:
			| { readonly role: 'home' | 'partner'; readonly people?: readonly object[] }
			| { readonly tenantId: string }
	): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, request);
		expect(asked.status).toBe(201);
		const { id, url } = asked.body as { id: string; url: string };
		platform.logGuard.addCanary(url.split('/').at(-1) ?? '');
		return id;
	};

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				['acme', { chartVersion: CHART_VERSION, domain: 'acme.example.com' }],
				['globex', { chartVersion: CHART_VERSION, domain: 'globex.example.com' }],
				['hooli', { chartVersion: CHART_VERSION, domain: 'hooli.example.com' }],
				[
					'initech',
					{
						chartVersion: CHART_VERSION,
						domain: 'initech.example.com',
						status: 'failed',
						suspended: true
					}
				],
				['umbrella', { chartVersion: CHART_VERSION, domain: 'umbrella.example.com' }]
			])
		);
		// The platform knows an onboarding app, as it must for an update URL to be asked for: no test here
		// runs a session of it.
		const onboarding = makeOnboardingSettings();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				...onboarding.settings,
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN,
				BRIDGE_MICROSOFT_CLIENT_ID: APP_ID,
				ORGANIZATIONS_HOMESERVER_URL_PATTERN:
					'http://chat-org-{organization}-twake-synapse.saas-a.svc:8008',
				ORGANIZATIONS_TWAKE_CHAT_URL_PATTERN: 'https://chat.{domain}',
				LDAP_REST_URL: directory.url,
				LDAP_REST_SERVICE_ID: directory.serviceId,
				LDAP_REST_HMAC_SECRET: directory.secret,
				// What the directory said of a person is kept for as long as it may be, so that a run on a
				// slow machine reads a person it has listed as before.
				LDAP_REST_CACHE_SECONDS: '300'
			}
		});
		for (const secret of [
			DASHBOARD_TOKEN,
			TWAKE_PRO_TOKEN,
			onboarding.keyCanary,
			directory.secret,
			...directory.secrets
		]) {
			platform.logGuard.addCanary(secret);
		}

		// An organization whose bridge waits for its home tenant, one whose bridge the control plane no
		// longer deploys, one whose creation failed at the control plane, and one that is deleting.
		const globex = await createBridge(
			{
				organizationId: 'globex',
				serverName: 'globex.example.com',
				homeserverUrl: 'http://chat-org-globex-twake-synapse.saas-a.svc:8008',
				twakeChatUrl: 'https://chat.globex.example.com'
			},
			201
		);
		await signAgreement(platform, globex);
		const hooli = await createBridge(
			{
				organizationId: 'hooli',
				serverName: 'hooli.example.com',
				homeserverUrl: 'http://chat-org-hooli-twake-synapse.saas-a.svc:8008',
				twakeChatUrl: 'https://chat.hooli.example.com'
			},
			201
		);
		await setBridgeState(platform.databaseUrl, hooli, 'deleting');
		const soylent = await createBridge(
			{
				organizationId: 'soylent',
				serverName: 'soylent.example.com',
				homeserverUrl: 'http://chat-org-soylent-twake-synapse.saas-a.svc:8008',
				twakeChatUrl: 'https://chat.soylent.example.com'
			},
			201
		);
		const initech = await createBridge(
			{
				organizationId: 'initech',
				serverName: 'initech.example.com',
				homeserverUrl: 'http://chat-org-initech-twake-synapse.saas-a.svc:8008',
				twakeChatUrl: 'https://chat.initech.example.com',
				tenants: { home: INITECH_HOME, partners: [] }
			},
			502
		);
		// One that runs, with its home tenant and a partner's.
		const acme = await createBridge(
			{
				organizationId: 'acme',
				serverName: 'acme.example.com',
				homeserverUrl: homeserver.url,
				twakeChatUrl: 'https://chat.acme.example.com',
				tenants: { home: ACME_HOME, partners: [STARK] }
			},
			201
		);
		await signAgreement(platform, acme);
		// The platform's session set its home tenant up, with the optional permissions that its tenant admin
		// ticked, all three, and stopped at a step in its partner's, where its tenant admin ticked none.
		await saveTenantSetup(platform.databaseUrl, acme, ACME_HOME.id, {
			state: 'done',
			failedStep: null,
			optionalConsents: ['files', 'photos', 'edits']
		});
		// Microsoft refused the invitations because of the tenant's guest invite settings, which a role of the
		// admin's account would have got round: the step left, with the roles that would let an account make it.
		await saveTenantSetup(platform.databaseUrl, acme, STARK.id, {
			state: 'incomplete',
			failedStep: 'invitation',
			left: [{ step: 'invitation', reason: 'guest invite settings' }]
		});
		const entry = (localpart: string, email: string, tenants: readonly string[]) => ({
			matrixUserId: `@${localpart}:acme.example.com`,
			email,
			tenants
		});
		const entries = [
			entry('adam', 'adam@acme.example.com', [ACME_HOME.name, STARK.name]),
			entry('mia', 'mia@stark.example.com', [STARK.name]),
			entry('dana', 'dana@acme.example.com', [ACME_HOME.name]),
			entry('leaver', 'leaver@acme.example.com', [ACME_HOME.name]),
			entry('j', 'j@acme.example.com', [ACME_HOME.name])
		];
		const listed = await platform.callApi('PUT', `/bridges/${acme}/allowlist`, entries);
		expect(listed.status).toBe(200);
		// The session assigned the accounts of the people whom the allowlist named for the home tenant then,
		// and a person was added to it since: `j`, whose account no session has seen, is a change waiting.
		// Another was removed from it since: `gone`, whose assigned account is a departure waiting.
		for (const { matrixUserId, email, tenants } of entries) {
			if (tenants.includes(ACME_HOME.name) && matrixUserId !== '@j:acme.example.com') {
				await saveAssignedAccount(platform.databaseUrl, acme, ACME_HOME.id, {
					matrixUserId,
					address: email
				});
			}
		}
		await saveAssignedAccount(platform.databaseUrl, acme, ACME_HOME.id, {
			matrixUserId: '@gone:acme.example.com',
			address: 'gone@acme.example.com'
		});
		// An internal user makes a link by signing in at Microsoft, which no test does: three are in the
		// bridge's database as they would be. Dana's entry was given another address since.
		await saveBridgeLink(platform, inject('postgresAdminUrl'), acme, {
			matrixUserId: '@adam:acme.example.com',
			tenantId: ACME_HOME.id,
			kind: 'licensed',
			teamsUserId: randomUUID(),
			brokenAt: null
		});
		await saveBridgeLink(platform, inject('postgresAdminUrl'), acme, {
			matrixUserId: '@mia:acme.example.com',
			tenantId: STARK.id,
			kind: 'guest',
			teamsUserId: randomUUID(),
			brokenAt: BROKEN_AT
		});
		await saveBridgeLink(platform, inject('postgresAdminUrl'), acme, {
			matrixUserId: '@dana:acme.example.com',
			tenantId: ACME_HOME.id,
			kind: 'licensed',
			teamsUserId: randomUUID(),
			brokenAt: null,
			accountEmail: 'dana.former@acme.example.com'
		});
		// The connection URLs that are not used yet: two for a partner tenant of the bridge that runs, the
		// first of which names the people it gives access to, one on the allowlist and one who is not, and
		// the second of which a tenant admin tried and refused the consent of; and one for the home tenant
		// that the other waits for.
		const acmeConnection = await askConnection(acme, {
			role: 'partner',
			people: [
				{ matrixUserId: '@adam:acme.example.com' },
				{ matrixUserId: '@rob:acme.example.com', email: 'rob@acme.example.com' }
			]
		});
		const acmeFailedConnection = await askConnection(acme, { role: 'partner' });
		await failConnection(
			platform.databaseUrl,
			acmeFailedConnection,
			'consent refused',
			CONSENT_REFUSED_AT
		);
		const globexConnection = await askConnection(globex, { role: 'home' });
		// An update URL, for the home tenant that a person was added to since its session.
		const acmeUpdate = await askConnection(acme, { tenantId: ACME_HOME.id });

		masks = {
			values: new Map([
				[acme, SAMPLE_BRIDGE_IDS.acme],
				[globex, SAMPLE_BRIDGE_IDS.globex],
				[hooli, SAMPLE_BRIDGE_IDS.hooli],
				[initech, SAMPLE_BRIDGE_IDS.initech],
				[soylent, SAMPLE_BRIDGE_IDS.soylent],
				[homeserver.url, SAMPLE_ACME_HOMESERVER],
				[acmeConnection, SAMPLE_CONNECTION_IDS.acme],
				[acmeFailedConnection, SAMPLE_CONNECTION_IDS.acmeFailed],
				[acmeUpdate, SAMPLE_CONNECTION_IDS.acmeUpdate],
				[globexConnection, SAMPLE_CONNECTION_IDS.globex]
			]),
			instants: SAMPLE_INSTANTS
		};
	}, 600_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		if (!closedWorkplace) await workplace?.close();
		await homeserver?.close();
		await directory?.close();
		expect(failures).toEqual([]);
	});

	describe('the Twake dashboard', () => {
		it('lists every organization with its bridge and its tenants, and keeps a bridge whose organization is no longer deployed', async () => {
			const answer = await callDashboard('/organizations');

			await expectSample('dashboard-organizations', answer, masks);
			expect(answer.headers.get('cache-control')).toBe('no-store');
		});

		it.each([...ORGANIZATIONS, { organization: 'soylent', sample: 'not-deployed' }])(
			'reads $organization, whose bridge is $sample',
			async ({ organization, sample }) => {
				const answer = await callDashboard(`/organizations/${organization}`);

				await expectSample(`dashboard-organization-${sample}`, answer, masks);
			}
		);

		it('refuses an organization that nobody knows, and an id that cannot be one', async () => {
			for (const id of ['nowhere', '-nowhere', 'now%20here']) {
				await expectSample('refusal-not-found', await callDashboard(`/organizations/${id}`), masks);
			}
		});

		it('refuses a call without its token', async () => {
			const answer = await callApplication(platform, '/dashboard/organizations');

			await expectSample('refusal-unauthorized', answer);
		});

		it('reads no more than the organizations, and has no change but the creation and the deletion of a bridge', async () => {
			for (const [method, path] of [
				['GET', '/organizations/acme/tenants'],
				['GET', '/organizations/acme/allowlist'],
				['GET', '/organizations/acme/directory?q=acme'],
				['POST', '/organizations'],
				['PUT', '/organizations/acme/allowlist']
			]) {
				// A change names its person, wherever it goes: the routes that are not there answer then.
				const answer = await callApplication(platform, `/dashboard${path}`, {
					token: DASHBOARD_TOKEN,
					actor: encodeURIComponent(OWNERS.acme),
					method
				});
				await expectSample('refusal-not-found', answer);
			}
		});
	});

	describe('Twake Pro', () => {
		it.each(ORGANIZATIONS)(
			'reads the organization $organization, whose bridge is $sample, for the person the directory lists as its owner',
			async ({ organization, sample }) => {
				const answer = await callTwakePro(OWNERS[organization], `/organizations/${organization}`);

				await expectSample(`twake-pro-organization-${sample}`, answer, masks);
				expect(answer.headers.get('cache-control')).toBe('no-store');
			}
		);

		it.each(ORGANIZATIONS)(
			'reads the tenants of $organization, whose bridge is $sample, with its connection URLs not used yet',
			async ({ organization, sample }) => {
				const answer = await callTwakePro(
					OWNERS[organization],
					`/organizations/${organization}/tenants`
				);

				await expectSample(`twake-pro-tenants-${sample}`, answer, masks);
			}
		);

		// The directory is asked for the allowlist's people once, and what it answers is kept: this runs
		// before the answer that names them, while the directory does not answer, and the person who
		// asks is known from the reads above.
		it('tells that the directory does not answer, and names nobody, where the person is known already', async () => {
			directory.setAvailable(false);
			let answer: ApplicationAnswer;
			try {
				answer = await callTwakePro(OWNERS.acme, '/organizations/acme/allowlist');
			} finally {
				directory.setAvailable(true);
			}

			await expectSample('twake-pro-allowlist-directory-unavailable', answer, masks);
		});

		it('reads the allowlist with the person the directory gives for each entry and the state of each link', async () => {
			const answer = await callTwakePro(OWNERS.acme, '/organizations/acme/allowlist');

			await expectSample('twake-pro-allowlist-running', answer, masks);
		});

		it('reads no allowlist for an organization without a bridge', async () => {
			const answer = await callTwakePro(OWNERS.umbrella, '/organizations/umbrella/allowlist');

			await expectSample('twake-pro-allowlist-without-bridge', answer, masks);
		});

		it('searches the organization’s people, and tells who the allowlist has', async () => {
			const answer = await callTwakePro(OWNERS.acme, '/organizations/acme/directory?q=acme');

			await expectSample('twake-pro-directory', answer, masks);
		});

		it('refuses a search that is not one', async () => {
			for (const query of ['q=a', 'q=', '', 'q=acme&page=0', 'q=acme&page=one', 'q=acme&other=1']) {
				const answer = await callTwakePro(
					OWNERS.acme,
					`/organizations/acme/directory${query === '' ? '' : `?${query}`}`
				);
				await expectSample('refusal-invalid', answer);
			}
		});

		it('has no account to name for an organization without a bridge, and tells so to a search', async () => {
			const answer = await callTwakePro(
				OWNERS.umbrella,
				'/organizations/umbrella/directory?q=umbrella'
			);

			await expectSample('refusal-not-found', answer);
		});

		it('refuses the organizations that the person does not own, those nobody knows and the ids that cannot be one, alike, on every route', async () => {
			for (const route of ['', '/tenants', '/allowlist', '/directory?q=acme']) {
				for (const id of ['globex', 'nowhere', '-nowhere', 'now%20here']) {
					await expectSample(
						'refusal-forbidden',
						await callTwakePro(OWNERS.acme, `/organizations/${id}${route}`)
					);
				}
			}
			await expectSample(
				'refusal-forbidden',
				await callTwakePro('nobody@acme.example.com', '/organizations/acme/tenants')
			);
		});

		it('lets in the owner and the admins that the directory lists, whatever the case of their address and the way it is sent, and none of the others that it lists', async () => {
			const domain = 'acme.example.com';
			const sent = [
				encodeURIComponent(OWNERS.acme),
				encodeURIComponent(`ADAM@${domain.toUpperCase()}`),
				`adam@${domain}`
			];
			for (const actor of sent) {
				const answer = await callApplication(platform, '/twake-pro/organizations/acme', {
					token: TWAKE_PRO_TOKEN,
					actor
				});
				expect([actor, answer.status]).toEqual([actor, 200]);
			}
			for (const uid of ['moe', 'mia', 'dana', 'rob']) {
				await expectSample(
					'refusal-forbidden',
					await callTwakePro(`${uid}@${domain}`, '/organizations/acme')
				);
			}
		});

		it('reads no list of organizations, and creates and deletes no bridge', async () => {
			for (const [method, path] of [
				['GET', '/organizations'],
				['POST', '/organizations'],
				['POST', '/organizations/acme/bridge'],
				['PUT', '/organizations/acme/allowlist'],
				['POST', '/organizations/acme/tenants'],
				['DELETE', '/organizations/acme/bridge']
			]) {
				const answer = await callApplication(platform, `/twake-pro${path}`, {
					token: TWAKE_PRO_TOKEN,
					actor: encodeURIComponent(OWNERS.acme),
					method
				});
				await expectSample('refusal-not-found', answer);
			}
		});

		it('refuses a call that names nobody, and any other token', async () => {
			await expectSample(
				'refusal-actor-required',
				await callApplication(platform, '/twake-pro/organizations/acme', {
					token: TWAKE_PRO_TOKEN
				})
			);
			await expectSample(
				'refusal-unauthorized',
				await callApplication(platform, '/twake-pro/organizations/acme', {
					token: DASHBOARD_TOKEN,
					actor: encodeURIComponent(OWNERS.acme)
				})
			);
		});

		it('lets nobody in while the directory does not answer, a person it has not told of yet', async () => {
			directory.setAvailable(false);
			let answer: ApplicationAnswer;
			try {
				answer = await callTwakePro('fiona@acme.example.com', '/organizations/acme');
			} finally {
				directory.setAvailable(true);
			}

			await expectSample('refusal-directory-unavailable', answer);
		});
	});

	// The trace holds the changes of the sample, written as the tables keep them, with the ids and the
	// instants of the sample. The platform's own records of this world are older than the first of
	// them, so that a page of six ends before them.
	describe('the trace', () => {
		beforeAll(async () => {
			const adam = makeApplicationAuthor(
				'twake-pro',
				'adam@acme.example.com',
				'organization-admin'
			);
			const lena = 'lena@linagora.example.com';
			await saveTraceRecords(platform.databaseUrl, [
				{
					id: 56,
					at: new Date('2026-12-14T09:30:00.000Z'),
					author: COMMAND_LINE_AUTHOR,
					organizationId: 'acme',
					action: 'bridge.create',
					targets: [{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.acme, change: 'added' }],
					outcome: 'done'
				},
				{
					id: 57,
					at: new Date('2026-12-17T14:30:00.000Z'),
					author: makeConsoleAuthor(lena, 'platform-admin'),
					organizationId: 'acme',
					action: 'tenants.set',
					targets: [
						{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.acme, change: null },
						{ kind: 'tenant', id: ACME_HOME.id, change: 'changed' }
					],
					outcome: 'done'
				},
				{
					id: 58,
					at: new Date('2026-12-17T15:02:00.000Z'),
					author: adam,
					organizationId: 'acme',
					action: 'connection.use',
					targets: [
						{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.acme, change: null },
						{ kind: 'tenant', id: STARK.id, change: 'added' },
						{ kind: 'connection', id: SAMPLE_CONNECTION_IDS.acme, change: 'removed' }
					],
					outcome: 'done'
				},
				{
					id: 59,
					at: new Date('2026-12-18T10:18:00.000Z'),
					author: adam,
					organizationId: 'acme',
					action: 'allowlist.set',
					targets: [{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.acme, change: null }],
					outcome: 'invalid'
				},
				{
					id: 60,
					at: new Date('2026-12-18T10:20:00.000Z'),
					author: adam,
					organizationId: 'acme',
					action: 'allowlist.set',
					targets: [
						{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.acme, change: null },
						{ kind: 'matrix-user', id: '@mia:acme.example.com', change: 'added' }
					],
					outcome: 'done'
				},
				{
					id: 61,
					at: new Date('2026-12-18T16:45:00.000Z'),
					author: makeApplicationAuthor('dashboard', lena, 'platform-admin'),
					organizationId: 'initech',
					action: 'bridge.create',
					targets: [{ kind: 'bridge', id: SAMPLE_BRIDGE_IDS.initech, change: null }],
					outcome: 'failed',
					step: 'registrations',
					reason: 'The control plane answered 503 to the update of initech'
				}
			]);
		});

		it('is read whole by the Twake dashboard, newest first, with each author and the step and reason of a failure', async () => {
			await expectSample('dashboard-trace', await callDashboard('/trace?limit=6'));
		});

		it('lists the people who acted for the Twake dashboard, and tells that the command line did', async () => {
			await expectSample('dashboard-trace-people', await callDashboard('/trace/people'));
		});

		it('refuses a filter that is none of the words of its parameter', async () => {
			await expectSample('refusal-invalid', await callDashboard('/trace?outcome=weird'));
		});

		it("tells an organization's admin their organization's trace, with the people of LINAGORA told as LINAGORA", async () => {
			await expectSample(
				'twake-pro-trace',
				await callTwakePro(OWNERS.acme, '/organizations/acme/trace?limit=5')
			);
		});

		it('lists the people who acted in the organization for Twake Pro, and tells that LINAGORA did', async () => {
			await expectSample(
				'twake-pro-trace-people',
				await callTwakePro(OWNERS.acme, '/organizations/acme/trace/people')
			);
		});
	});

	// The statements of a month, which the platform counts from the periods of its bridges' links: a
	// link is made by signing in at Microsoft, which no test does, so that the periods are put in the
	// platform's database as the copy of a bridge's periods does. The months are this one and the one
	// before on the platform's own clock, which every sample holds as 2026-12 and 2026-11.
	describe('the statements', () => {
		const bridgeIds = new Map<string, string>();

		const callTwakeProFile = (
			actor: string,
			path: string
		): ReturnType<typeof callApplicationFile> =>
			callApplicationFile(platform, `/twake-pro${path}`, {
				token: TWAKE_PRO_TOKEN,
				actor: encodeURIComponent(actor)
			});
		const callDashboardFile = (path: string): ReturnType<typeof callApplicationFile> =>
			callApplicationFile(platform, `/dashboard${path}`, { token: DASHBOARD_TOKEN });
		const seedAccounts = (
			organization: string,
			localparts: readonly string[],
			startedAt: Date,
			endedAt: Date | null
		): Promise<void> =>
			saveCopiedLinkPeriods(
				platform.databaseUrl,
				localparts.map((localpart) => ({
					bridgeId: bridgeIds.get(organization) ?? '',
					matrixUserId: `@${localpart}:${organization}.example.com`,
					startedAt,
					endedAt
				}))
			);

		beforeAll(async () => {
			const sampleIds = new Map(
				[...(masks.values ?? new Map<string, string>())].map(([id, constant]) => [constant, id])
			);
			for (const organization of ['acme', 'globex', 'hooli', 'soylent'] as const) {
				bridgeIds.set(organization, sampleIds.get(SAMPLE_BRIDGE_IDS[organization]) ?? '');
			}
			monthMasks = {
				values: new Map([...(masks.values ?? new Map<string, string>()), ...sampleMonths]),
				instants: masks.instants
			};
			// Three people are billed this month, and three were the month before, one of whom left and
			// one of whom came; hooli's two were billed the month before alone.
			await seedAccounts('acme', ['adam', 'leaver'], months.inPrevious(3), null);
			await seedAccounts('acme', ['dana'], months.inPrevious(3), months.inPrevious(20));
			await seedAccounts('acme', ['mia'], months.startOfCurrent, null);
			await seedAccounts(
				'hooli',
				['harriet', 'hazel'],
				months.inPrevious(5),
				months.inPrevious(20)
			);
		});

		it('tells the months that have a statement, from the first that the organization or the platform has to this one', async () => {
			await expectSample(
				'twake-pro-statements',
				await callTwakePro(OWNERS.acme, '/organizations/acme/statements'),
				monthMasks
			);
			await expectSample('dashboard-statements', await callDashboard('/statements'), monthMasks);
		});

		it('reads the statement of an organization, each person once, with the name the directory gives, and what changed since the month before', async () => {
			const route = `/organizations/acme/statements/${months.current}`;

			const answer = await callTwakePro(OWNERS.acme, route);

			await expectSample('statement', answer, monthMasks);
			expect(answer.headers.get('cache-control')).toBe('no-store');
			await expectSample('statement', await callDashboard(route), monthMasks);
		});

		it('tells that the directory does not answer, and names nobody', async () => {
			directory.setAvailable(false);
			let answer: ApplicationAnswer;
			try {
				answer = await callTwakePro(
					OWNERS.acme,
					`/organizations/acme/statements/${months.current}`
				);
			} finally {
				directory.setAvailable(true);
			}

			await expectSample('statement-directory-unavailable', answer, monthMasks);
		});

		it("reads every organization's statement of the month, one line each", async () => {
			const answer = await callDashboard(`/statements/${months.current}`);

			await expectSample('dashboard-statements-month', answer, monthMasks);
		});

		it('hands the statements over as files, in the language asked, French by default, that open in a spreadsheet', async () => {
			const statement = await callTwakeProFile(
				OWNERS.acme,
				`/organizations/acme/statements/${months.current}/csv`
			);
			const month = await callDashboardFile(`/statements/${months.current}/csv`);

			for (const file of [statement, month]) {
				expect(file.status).toBe(200);
				expect(file.headers.get('content-type')).toBe('text/csv; charset=utf-8');
				expect([...file.bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
			}
			expect(statement.headers.get('content-disposition')).toBe(
				`attachment; filename="statement-acme.example.com-${months.current}.csv"`
			);
			expect(month.headers.get('content-disposition')).toBe(
				`attachment; filename="statements-${months.current}.csv"`
			);
			await expectFileSample('statement', readFileText(statement), sampleMonths);
			await expectFileSample('dashboard-statements-month', readFileText(month), sampleMonths);
		});

		it('reads the first month of an organization with no month before, where everybody joined, and tells that the directory does not know an organization that it has none of', async () => {
			await seedAccounts('globex', ['gus'], months.startOfCurrent, null);
			await seedAccounts('soylent', ['sam'], months.startOfCurrent, null);
			try {
				await expectSample(
					'statement-first-month',
					await callTwakePro(OWNERS.globex, `/organizations/globex/statements/${months.current}`),
					monthMasks
				);
				await expectSample(
					'statement-directory-unknown',
					await callDashboard(`/organizations/soylent/statements/${months.current}`),
					monthMasks
				);
			} finally {
				// What the later tests read is the platform's before these two organizations had a person.
				await clearLinkPeriods(platform.databaseUrl, bridgeIds.get('globex') ?? '');
				await clearLinkPeriods(platform.databaseUrl, bridgeIds.get('soylent') ?? '');
			}
		});

		it('refuses what is no month, a language that is none and a month that has no statement, as every read refuses', async () => {
			const statements = '/organizations/acme/statements';
			for (const month of ['2026-13', 'december', '2026-12-01']) {
				await expectSample(
					'refusal-invalid',
					await callTwakePro(OWNERS.acme, `${statements}/${month}`)
				);
				await expectSample('refusal-invalid', await callDashboard(`/statements/${month}`));
			}
			await expectSample(
				'refusal-invalid',
				await callTwakePro(OWNERS.acme, `${statements}/${months.current}/csv?language=pt`)
			);
			for (const month of [formatMonthBefore(months.previous), formatMonthAfter(months.current)]) {
				await expectSample(
					'refusal-not-found',
					await callTwakePro(OWNERS.acme, `${statements}/${month}`)
				);
				await expectSample('refusal-not-found', await callDashboard(`/statements/${month}`));
			}
			await expectSample(
				'refusal-not-found',
				await callTwakePro(OWNERS.umbrella, `/organizations/umbrella/statements/${months.current}`)
			);
		});

		it('refuses the statements of an organization that the person does not own, and a call without its token or its actor', async () => {
			const route = `/organizations/acme/statements/${months.current}`;
			await expectSample('refusal-forbidden', await callTwakePro(OWNERS.globex, route));
			await expectSample('refusal-forbidden', await callTwakePro(OWNERS.globex, `${route}/csv`));
			await expectSample(
				'refusal-actor-required',
				await callApplication(platform, `/twake-pro${route}`, { token: TWAKE_PRO_TOKEN })
			);
			await expectSample(
				'refusal-unauthorized',
				await callApplication(platform, `/dashboard/statements/${months.current}`, {
					token: TWAKE_PRO_TOKEN
				})
			);
		});
	});

	// The control plane goes away last: what it says of an organization is not told then, and the
	// bridge, which the platform holds itself, is.
	describe('when the control plane does not answer', () => {
		beforeAll(async () => {
			await workplace.close();
			closedWorkplace = true;
		});

		it('refuses the list', async () => {
			await expectSample(
				'refusal-control-plane-unavailable',
				await callDashboard('/organizations')
			);
		});

		it('still tells the bridge of an organization, with no deployment, no domain and no proposal', async () => {
			const answer = await callDashboard('/organizations/globex');

			await expectSample('dashboard-organization-control-plane-unavailable', answer, masks);
		});

		it('cannot tell that an organization without a bridge exists', async () => {
			const answer = await callDashboard('/organizations/umbrella');

			await expectSample('refusal-control-plane-unavailable', answer);
		});

		it('still counts the statements of the month, which the platform holds itself, and gives no domain to any organization', async () => {
			const answer = await callDashboard(`/statements/${months.current}`);

			await expectSample(
				'dashboard-statements-month-control-plane-unavailable',
				answer,
				monthMasks
			);
		});
	});

	it('is held to a sample by a test for each of the samples that the docs hold', async () => {
		expect(listComparedSamplesOf('reads')).toEqual(await listSamplesOf('reads'));
		expect(listComparedFileSamples()).toEqual(await listFileSamples());
	});
});
