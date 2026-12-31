import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { signAgreement } from './harness/agreements.js';
import {
	callApplication,
	UNUSABLE_ACTORS,
	type ApplicationAnswer
} from './harness/applications.js';
import { makeToken } from './harness/bridge-process.js';
import { visit } from './harness/browser.js';
import { makeOnboardingSettings } from './harness/certificates.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization,
	type FakeUser
} from './harness/fake-ldap-rest.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import {
	fetchStoredConnectionAuthor,
	fetchStoredTraceAuthors,
	markConnectionUsed,
	refuseConnections,
	readTenantAccounts,
	removeTenantSetup,
	saveAssignedAccount,
	saveBridgeLink,
	saveTenantSetup,
	setBridgeState,
	spoilBridgeDatabasePassword,
	type StoredAuthor,
	type StoredTraceAuthor
} from './harness/postgres.js';
import {
	expectSample,
	listComparedSamplesOf,
	listSamplesOf,
	type AnswerMasks
} from './harness/samples.js';
import { waitUntil } from './harness/wait.js';
import { AGREEMENT_VERSION } from '../src/platform/agreement/text.js';

// What Twake Pro and the Twake dashboard change in the platform, each answer held to its sample in
// the docs (docs/applications-api-samples/), and each change to the author it is recorded under:
// the person the call names, the application it came through and the role it was let in with. The
// platform runs without the console: there is no single sign-on in this suite. The suite runs in
// order: a test that needs the platform as the one before left it says so.
const DASHBOARD_TOKEN = makeToken();
const TWAKE_PRO_TOKEN = makeToken();
// The control plane holds an update for the minutes that it deploys and checks an organization's
// releases, where a call of an application gives up after seconds.
const ANSWER_DEADLINE_MS = 20_000;
const START_TIMEOUT_MS = 180_000;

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
const GLOBEX_HOME = {
	id: randomUUID(),
	name: 'Globex Corporation',
	emailDomains: ['globex.example.com']
};
const INITECH_HOME = {
	id: '2d9c7a41-e3b8-4c05-b6f2-8a1d4e7c9b36',
	name: 'Initech',
	emailDomains: ['initech.example.com']
};

// What the platform makes when it is asked, which a sample holds as a constant.
const SAMPLE_BRIDGE_IDS = {
	acme: '5d2f8a1c9e47',
	initech: 'f08b4d6a2c13',
	umbrella: '8e1b7d40f2a6'
} as const;
const SAMPLE_HOMESERVERS = {
	acme: 'http://chat-org-acme-twake-synapse.saas-a.svc:8008',
	initech: 'http://chat-org-initech-twake-synapse.saas-a.svc:8008',
	umbrella: 'http://chat-org-umbrella-twake-synapse.saas-a.svc:8008'
} as const;
const SAMPLE_CONNECTION_ID = '0b5c7e92-3d14-4a68-b9f1-6e8a2c4d7f03';
const SAMPLE_CONNECTION_URL =
	'https://teams-connect.example.com/connect/hV3kQ9tZ1sYb7RwXc5Nd2LmEa8Pf4JgU6oTiKqWyBzA';
const SAMPLE_INSTANTS = {
	acceptedAt: '2026-12-21T08:40:00.000Z',
	expiresAt: '2026-12-21T09:30:00.000Z',
	revokedAt: '2026-12-15T10:12:00.000Z',
	appliedAt: '2026-12-18T16:45:00.000Z'
};

// Soylent is deployed by no control plane.
type OrganizationName =
	'acme' | 'globex' | 'hooli' | 'initech' | 'soylent' | 'umbrella' | 'vandelay';

// A person of an organization's directory, whose address is built on the organization's domain.
function makeAddress(uid: string, organization: OrganizationName): string {
	return `${uid}@${organization}.example.com`;
}
function makeUser(
	uid: string,
	displayName: string,
	role: FakeUser['role'],
	organization: OrganizationName,
	options: { readonly disabled?: boolean } = {}
): FakeUser {
	return {
		uid,
		displayName,
		mail: makeAddress(uid, organization),
		role,
		...(options.disabled === true ? { disabled: true } : {})
	};
}
function makeOrganization(
	id: OrganizationName,
	name: string,
	users: readonly FakeUser[]
): FakeOrganization {
	return { id, name, domain: `${id}.example.com`, users };
}

// Each organization has an owner, who is the person that Twake Pro names for it, and Acme has the
// admins and the others that the directory lists beside.
const OLGA = makeAddress('olga', 'acme');
const ADAM = makeAddress('adam', 'acme');
const MOE = makeAddress('moe', 'acme');
// Nora is named in the asks for a connection URL alone: the platform remembers the people that the
// directory lists, so that a later test can no longer ask it about them while it does not answer. A
// partner knows Nora by another address than the directory's.
const NORA_ELSEWHERE = makeAddress('nora.newcomer', 'acme');
const MIA = makeAddress('mia', 'acme');
const ROB = makeAddress('rob', 'acme');
const DANA = makeAddress('dana', 'acme');
const GUS = makeAddress('gus', 'globex');
const HARRIET = makeAddress('harriet', 'hooli');
const IAN = makeAddress('ian', 'initech');
// Vandelay's owner: the organization has no bridge, and Twake Pro makes none.
const VAL = makeAddress('val', 'vandelay');
// A platform admin as the Twake dashboard names them, whom no directory lists, and who writes their
// address with capitals that the platform writes small.
const PAULA = makeAddress('paula', 'umbrella');
const PAULA_IN_CAPITALS = PAULA.toUpperCase();
const DIRECTORY: readonly FakeOrganization[] = [
	makeOrganization('acme', 'Acme Industries', [
		makeUser('olga', 'Olga Owner', 'owner', 'acme'),
		makeUser('adam', 'Adam Admin', 'admin', 'acme'),
		makeUser('moe', 'Moe Moderator', 'moderator', 'acme'),
		makeUser('mia', 'Mia Member', 'member', 'acme'),
		makeUser('rob', 'Rob Brown', 'member', 'acme'),
		makeUser('nora', 'Nora Newcomer', 'member', 'acme'),
		makeUser('dana', 'Dana Disabled', 'member', 'acme', { disabled: true })
	]),
	makeOrganization('globex', 'Globex Corporation', [
		makeUser('gus', 'Gus Owner', 'owner', 'globex')
	]),
	makeOrganization('hooli', 'Hooli', [makeUser('harriet', 'Harriet Owner', 'owner', 'hooli')]),
	makeOrganization('initech', 'Initech', [makeUser('ian', 'Ian Owner', 'owner', 'initech')]),
	makeOrganization('vandelay', 'Vandelay Industries', [
		makeUser('val', 'Val Owner', 'owner', 'vandelay')
	])
];

// The author of a record that Twake Pro's person made, as the platform's tables keep it: the address
// is the one the call named, in lowercase, and the single sign-on's subject is none.
function asTwakePro(email: string): StoredAuthor {
	return {
		kind: 'person',
		application: 'twake-pro',
		role: 'organization-admin',
		subject: null,
		email
	};
}
function asDashboard(email: string): StoredAuthor {
	return {
		kind: 'person',
		application: 'dashboard',
		role: 'platform-admin',
		subject: null,
		email
	};
}

// The author of a record, without the action and the outcome that tell what it recorded.
function readAuthor({ kind, application, role, subject, email }: StoredTraceAuthor): StoredAuthor {
	return { kind, application, role, subject, email };
}

// The route of an organization's allowlist entry, whose Matrix account is URL-encoded in the path.
function makeAllowlistPath(organization: OrganizationName, localpart: string): string {
	const account = encodeURIComponent(`@${localpart}:${organization}.example.com`);
	return `/organizations/${organization}/allowlist/${account}`;
}

// What the platform's admin API tells of a bridge, which the suite compares before and after a call
// that must change nothing.
interface BridgeView {
	readonly id: string;
	readonly state: string;
	readonly language: string;
	readonly failedStep: string | null;
	readonly tenants: { readonly home: unknown; readonly partners: readonly { id: string }[] };
	readonly allowlist: readonly { matrixUserId: string; email: string; tenants: string[] }[];
}
interface Asked {
	readonly connection: { readonly id: string; readonly url: string };
}

// The seven changes of Twake Pro, each with a body that would change something where the person is let
// in: the one that accepts the agreement gives all it takes, the one that asks for a URL asks for a
// partner's, the one that revokes a URL names a URL that is
// pending, the ones that correct or disconnect a tenant name Acme's partner, and those of the
// allowlist add a person that the directory lists and take away one the allowlist has.
interface Change {
	readonly name: string;
	readonly method: 'POST' | 'PUT' | 'DELETE';
	readonly path: (pending: string) => string;
	readonly body?: unknown;
}
const ACCEPTANCE = {
	version: AGREEMENT_VERSION,
	language: 'fr',
	position: 'Directrice des systèmes d’information',
	hasRead: true,
	mayCommit: true
} as const;
const CHANGES: readonly Change[] = [
	{
		name: 'accepts the agreement',
		method: 'POST',
		path: () => '/agreement',
		body: ACCEPTANCE
	},
	{
		name: 'asks for a connection URL',
		method: 'POST',
		path: () => '/connections',
		body: { role: 'partner' }
	},
	{
		name: 'revokes a connection URL',
		method: 'DELETE',
		path: (pending) => `/connections/${pending}`
	},
	{
		name: 'corrects a tenant',
		method: 'PUT',
		path: () => `/tenants/${STARK.id}`,
		body: { name: 'Stark Industries', emailDomains: ['stark.example.com'] }
	},
	{
		name: 'disconnects a tenant',
		method: 'DELETE',
		path: () => `/tenants/${STARK.id}`
	},
	{
		name: 'sets an allowlist entry',
		method: 'PUT',
		path: () => `/allowlist/${encodeURIComponent(`@rob:acme.example.com`)}`,
		body: {}
	},
	{
		name: 'removes an allowlist entry',
		method: 'DELETE',
		path: () => `/allowlist/${encodeURIComponent(`@adam:acme.example.com`)}`
	}
];

describe('what Twake Pro and the Twake dashboard change in the platform', () => {
	let directory: FakeLdapRest;
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let platform: RunningPlatform;
	// The bridges the suite made, by organization.
	const bridgeIds = new Map<OrganizationName, string>();
	// A connection URL of Acme's that stays pending, which a refused call must not revoke.
	let pendingConnection = '';
	// The one that Twake Pro asks for, and revokes next, with its URL.
	let askedConnection = '';
	let askedUrl = '';

	// The person is named as an application names them: their address, URL-encoded.
	const callDashboard = (
		actor: string | undefined,
		method: string,
		path: string,
		body?: unknown
	): Promise<ApplicationAnswer> =>
		callApplication(platform, `/dashboard${path}`, {
			token: DASHBOARD_TOKEN,
			...(actor === undefined ? {} : { actor: encodeURIComponent(actor) }),
			method,
			...(body === undefined ? {} : { body })
		});
	const callTwakePro = (
		actor: string | undefined,
		method: string,
		path: string,
		body?: unknown
	): Promise<ApplicationAnswer> =>
		callApplication(platform, `/twake-pro${path}`, {
			token: TWAKE_PRO_TOKEN,
			...(actor === undefined ? {} : { actor: encodeURIComponent(actor) }),
			method,
			...(body === undefined ? {} : { body })
		});
	const makeMasks = (
		homeserverConstant: string,
		extra: readonly (readonly [string, string])[] = []
	): AnswerMasks => ({
		values: new Map<string, string>([
			[homeserver.url, homeserverConstant],
			...[...bridgeIds].flatMap(([organization, id]) => {
				const constant = (SAMPLE_BRIDGE_IDS as Record<string, string | undefined>)[organization];
				return constant === undefined ? [] : [[id, constant] as const];
			}),
			...extra
		]),
		instants: SAMPLE_INSTANTS
	});
	const getBridgeId = (organization: OrganizationName): string => {
		const id = bridgeIds.get(organization);
		if (id === undefined) throw new Error(`The suite made no bridge for ${organization}`);
		return id;
	};
	// The bridge that a creation's answer tells, as it made it or as it stopped.
	const getAnsweredBridgeId = (answer: ApplicationAnswer): string =>
		(answer.body as { bridge: { id: string } }).bridge.id;
	const createBridge = async (
		organization: OrganizationName,
		status: number,
		options: { readonly tenants?: unknown; readonly homeserverUrl?: string } = {}
	): Promise<string> => {
		const answer = await platform.callApi('POST', '/bridges', {
			organizationId: organization,
			serverName: `${organization}.example.com`,
			homeserverUrl: options.homeserverUrl ?? homeserver.url,
			twakeChatUrl: `https://chat.${organization}.example.com`,
			...(options.tenants === undefined ? {} : { tenants: options.tenants })
		});
		expect(answer.status).toBe(status);
		const created = answer.body as { id?: string; bridge?: { id: string } };
		const id = created.id ?? created.bridge?.id;
		if (id === undefined) throw new Error('The platform told no id for the bridge');
		bridgeIds.set(organization, id);
		return id;
	};
	const readBridge = async (organization: OrganizationName): Promise<BridgeView> =>
		(await platform.callApi('GET', `/bridges/${getBridgeId(organization)}`)).body as BridgeView;
	const listPendingConnections = async (organization: OrganizationName): Promise<string[]> =>
		(
			(await platform.callApi('GET', `/bridges/${getBridgeId(organization)}/connections`)).body as {
				connections: { id: string }[];
			}
		).connections.map(({ id }) => id);
	// Everything that a call refused must leave as it was: the bridges the platform keeps, with their
	// tenants and allowlists, the connection URLs pending and the records of the trace.
	const readEverything = async (): Promise<unknown> => ({
		bridges: (await platform.callApi('GET', '/bridges')).body,
		details: await Promise.all(
			[...bridgeIds.keys()].map((organization) => readBridge(organization))
		),
		pending: await Promise.all(
			[...bridgeIds.keys()].map((organization) => listPendingConnections(organization))
		),
		records: await countRecords()
	});
	const countRecords = async (): Promise<number> =>
		(await fetchStoredTraceAuthors(platform.databaseUrl)).length;
	// What the trace recorded after the first `count` records, whoever wrote them.
	const readRecordsSince = async (count: number): Promise<StoredTraceAuthor[]> =>
		(await fetchStoredTraceAuthors(platform.databaseUrl)).slice(count);
	// Waits until the trace holds `expected` records after the first `count`: a change that answered
	// once it was saved records how it ended when it did.
	const waitForRecords = async (count: number, expected: number): Promise<void> =>
		waitUntil(
			async () => (await readRecordsSince(count)).length >= expected,
			'the trace to tell how the change ended',
			{ timeoutMs: START_TIMEOUT_MS }
		);
	// Makes the call while the control plane holds its next update, and reads what the platform tells
	// before the update is released: a change that answers once it is saved answers while it is held.
	const callWhileUpdateHeld = async (
		call: () => Promise<ApplicationAnswer>,
		organization: OrganizationName,
		records: number
	): Promise<{
		readonly answer: ApplicationAnswer;
		readonly during: BridgeView;
		readonly recordedDuring: number;
	}> => {
		const held = workplace.holdNextUpdate();
		try {
			const answer = await Promise.race([call(), sleep(ANSWER_DEADLINE_MS, null)]);
			if (answer === null) throw new Error('The platform did not answer while the update was held');
			return {
				answer,
				during: await readBridge(organization),
				recordedDuring: (await readRecordsSince(records)).length
			};
		} finally {
			held.release();
		}
	};
	const addUrlCanary = (url: string): void => {
		platform.logGuard.addCanary(url.split('/').at(-1) ?? '');
	};
	// The values a creation is asked with, as the console proposes them for an organization.
	const makeCreationValues = (
		organization: OrganizationName,
		homeserverUrl: string = homeserver.url
	): { serverName: string; homeserverUrl: string; twakeChatUrl: string } => ({
		serverName: `${organization}.example.com`,
		homeserverUrl,
		twakeChatUrl: `https://chat.${organization}.example.com`
	});
	// An address of the host that nothing listens at, as a homeserver or a database that is down has.
	const makeClosedUrl = async (): Promise<URL> => {
		const closed = await startFakeHomeserver();
		const url = new URL(closed.url);
		await closed.close();
		return url;
	};

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map(
				(['acme', 'globex', 'hooli', 'initech', 'umbrella'] as const).map((organization) => [
					organization,
					{ chartVersion: CHART_VERSION, domain: `${organization}.example.com` }
				])
			)
		);
		// The platform knows an onboarding app, as it must for an update URL to be asked for: no test here
		// runs a session of it.
		const onboarding = makeOnboardingSettings();
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				...onboarding.settings,
				PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
				PLATFORM_TWAKE_PRO_TOKEN: TWAKE_PRO_TOKEN,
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
			...directory.secrets,
			// The platform keeps the people it acts for in its trace, and tells none in its logs.
			...[OLGA, ADAM, GUS, VAL, PAULA, PAULA_IN_CAPITALS]
		]) {
			platform.logGuard.addCanary(secret);
		}

		// An organization whose bridge runs, with its home tenant, a partner's, an allowlist and two
		// links, which a tenant admin would make by signing in at Microsoft.
		const acme = await createBridge('acme', 201, {
			tenants: { home: ACME_HOME, partners: [STARK] }
		});
		const listed = await platform.callApi('PUT', `/bridges/${acme}/allowlist`, [
			{
				matrixUserId: '@adam:acme.example.com',
				email: ADAM,
				tenants: [ACME_HOME.name, STARK.name]
			},
			{
				matrixUserId: '@mia:acme.example.com',
				email: 'mia@stark.example.com',
				tenants: [STARK.name]
			}
		]);
		expect(listed.status).toBe(200);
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
			brokenAt: null
		});
		await signAgreement(platform, acme);
		const asked = await platform.callApi('POST', `/bridges/${acme}/connections`, {
			role: 'partner'
		});
		expect(asked.status).toBe(201);
		pendingConnection = (asked.body as { id: string; url: string }).id;
		addUrlCanary((asked.body as { url: string }).url);

		// One that runs too, whose home tenant is taken away, one that is being deleted, and one whose
		// creation stopped at its registrations, which the Twake dashboard resumes.
		await createBridge('globex', 201, { tenants: { home: GLOBEX_HOME, partners: [STARK] } });
		const hooli = await createBridge('hooli', 201);
		await setBridgeState(platform.databaseUrl, hooli, 'deleting');
		workplace.refuseNextUpdate();
		await createBridge('initech', 502, { tenants: { home: INITECH_HOME, partners: [] } });
	}, 600_000);

	afterEach(() => {
		directory.setAvailable(true);
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await workplace?.close();
		await homeserver?.close();
		await directory?.close();
		expect(failures).toEqual([]);
	});

	// The Twake dashboard creates first: the bridge that exists, in the answer of its refusal, is
	// Acme's as the suite made it, before Twake Pro changes its tenants and its allowlist.
	describe('the Twake dashboard', () => {
		describe('creates the bridge of an organization, in the name of its person', () => {
			const path = '/organizations/umbrella/bridge';

			it.each([
				{ method: 'POST', path },
				{ method: 'DELETE', path: '/organizations/acme/bridge' },
				{ method: 'PUT', path: `/organizations/acme/tenants/${STARK.id}` },
				{ method: 'POST', path: '/organizations/acme/nothing-of-the-dashboard' }
			])(
				'refuses $method $path for a call that names nobody, or whose name is no address, wherever it goes, and changes nothing',
				async ({ method, path: called }) => {
					const before = await readEverything();

					for (const { actor } of UNUSABLE_ACTORS) {
						const answer = await callApplication(platform, `/dashboard${called}`, {
							token: DASHBOARD_TOKEN,
							method,
							...(actor === undefined ? {} : { actor })
						});
						await expectSample('refusal-actor-required', answer);
					}
					expect(await readEverything()).toEqual(before);
				}
			);

			it('refuses values that make no bridge, with what is wrong with each, and records the refusals, which say the same, once in the name of their person', async () => {
				const records = await countRecords();
				const bridges = (await platform.callApi('GET', '/bridges')).body;
				const values = makeCreationValues('umbrella');

				const notAnUrl = await callDashboard(PAULA, 'POST', path, {
					...values,
					homeserverUrl: 'not a url'
				});
				const notALanguage = await callDashboard(PAULA, 'POST', path, {
					...values,
					language: 'pt'
				});
				const withTenants = await callDashboard(PAULA, 'POST', path, {
					...values,
					tenants: { home: ACME_HOME, partners: [] }
				});
				const empty = await callDashboard(PAULA, 'POST', path, {});
				const nothing = await callDashboard(PAULA, 'POST', path);

				await expectSample('refusal-bridge-invalid', notAnUrl);
				await expectSample('refusal-bridge-language-invalid', notALanguage);
				for (const refused of [withTenants, empty, nothing]) {
					expect(refused).toMatchObject({ status: 400, body: { error: 'invalid' } });
				}
				// Five refusals of one kind of change by one person: the trace holds the first of them.
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'invalid', ...asDashboard(PAULA) }
				]);
				expect((await platform.callApi('GET', '/bridges')).body).toEqual(bridges);
			});

			it('refuses an organization that the control plane does not deploy', async () => {
				const records = await countRecords();

				const answer = await callDashboard(
					PAULA,
					'POST',
					'/organizations/soylent/bridge',
					makeCreationValues('soylent')
				);

				await expectSample('refusal-not-found', answer);
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'not found', ...asDashboard(PAULA) }
				]);
			});

			it('makes no bridge when the homeserver does not answer, and tells that it stopped there', async () => {
				const records = await countRecords();
				const bridges = (await platform.callApi('GET', '/bridges')).body;
				const gone = await makeClosedUrl();

				const answer = await callDashboard(
					PAULA,
					'POST',
					path,
					makeCreationValues('umbrella', gone.origin)
				);

				await expectSample('refusal-bridge-not-made', answer);
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'failed', ...asDashboard(PAULA) }
				]);
				expect((await platform.callApi('GET', '/bridges')).body).toEqual(bridges);
			});

			it('creates the bridge with no tenant, in the language it is asked in, which waits for its home tenant, and records it in the name of its person, whose address the platform writes in lowercase', async () => {
				const records = await countRecords();

				const answer = await callDashboard(PAULA_IN_CAPITALS, 'POST', path, {
					...makeCreationValues('umbrella'),
					language: 'de'
				});

				bridgeIds.set('umbrella', getAnsweredBridgeId(answer));
				await expectSample(
					'dashboard-bridge-created',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.umbrella)
				);
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'done', ...asDashboard(PAULA) }
				]);
				expect(await readBridge('umbrella')).toMatchObject({
					state: 'waiting for its home tenant',
					language: 'de',
					failedStep: null
				});
			});

			it('tells a bridge that exists as it stands, with its tenants, and changes nothing, its language included', async () => {
				const records = await countRecords();
				const bridges = (await platform.callApi('GET', '/bridges')).body;

				const answer = await callDashboard(PAULA, 'POST', '/organizations/acme/bridge', {
					...makeCreationValues('acme'),
					language: 'vi'
				});

				await expectSample('refusal-bridge-exists', answer, makeMasks(SAMPLE_HOMESERVERS.acme));
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'exists', ...asDashboard(PAULA) }
				]);
				expect((await platform.callApi('GET', '/bridges')).body).toEqual(bridges);
				expect(await readBridge('acme')).toMatchObject({ language: 'fr' });
			});

			describe('when the database of the bridge cannot be made', () => {
				let stopped: RunningPlatform;

				beforeAll(async () => {
					const databaseAdminUrl = new URL(inject('postgresAdminUrl'));
					databaseAdminUrl.port = (await makeClosedUrl()).port;
					stopped = await startPlatform(inject('postgresAdminUrl'), workplace, {
						settings: {
							PLATFORM_DASHBOARD_TOKEN: DASHBOARD_TOKEN,
							PLATFORM_DATABASE_ADMIN_URL: databaseAdminUrl.href
						}
					});
					stopped.logGuard.addCanary(DASHBOARD_TOKEN);
				}, 300_000);

				afterEach(() => {
					expect(stopped.findLogViolations()).toEqual([]);
				});

				afterAll(async () => {
					expect((await stopped?.stop()) ?? []).toEqual([]);
				});

				const askToCreateUmbrella = (language?: string): Promise<ApplicationAnswer> =>
					callApplication(stopped, `/dashboard${path}`, {
						token: DASHBOARD_TOKEN,
						actor: encodeURIComponent(PAULA),
						method: 'POST',
						body: {
							...makeCreationValues('umbrella'),
							...(language === undefined ? {} : { language })
						}
					});

				const readLanguageOf = async (bridgeId: string): Promise<unknown> =>
					((await stopped.callApi('GET', `/bridges/${bridgeId}`)).body as { language: unknown })
						.language;

				it('answers 502 with the step it stopped at and the bridge as it stands, in French when the creation asked for no language, which resumes with the next creation, and records the failure in the name of its person', async () => {
					const answer = await askToCreateUmbrella();

					const bridgeId = getAnsweredBridgeId(answer);
					await expectSample('refusal-bridge-stopped', answer, {
						values: new Map([
							[homeserver.url, SAMPLE_HOMESERVERS.umbrella],
							[bridgeId, SAMPLE_BRIDGE_IDS.umbrella]
						]),
						instants: SAMPLE_INSTANTS
					});
					expect(await fetchStoredTraceAuthors(stopped.databaseUrl)).toEqual([
						{ action: 'bridge.create', outcome: 'failed', ...asDashboard(PAULA) }
					]);
					expect(await readLanguageOf(bridgeId)).toBe('fr');
				});

				it('takes the language of a creation asked again for the bridge it stopped at, and keeps it when the next creation names none', async () => {
					const named = await askToCreateUmbrella('it');
					const bridgeId = getAnsweredBridgeId(named);
					expect(named.status).toBe(502);
					expect(await readLanguageOf(bridgeId)).toBe('it');

					const unnamed = await askToCreateUmbrella();

					expect(unnamed.status).toBe(502);
					expect(getAnsweredBridgeId(unnamed)).toBe(bridgeId);
					expect(await readLanguageOf(bridgeId)).toBe('it');
				});
			});
		});

		it.each(CHANGES)(
			'has no route that $name, even for a person it names, and changes nothing',
			async (change) => {
				const before = await readEverything();

				const answer = await callDashboard(
					PAULA,
					change.method,
					`/organizations/acme${change.path(pendingConnection)}`,
					change.body
				);

				await expectSample('refusal-not-found', answer);
				expect(await readEverything()).toEqual(before);
			}
		);
	});

	describe('Twake Pro', () => {
		describe('in the organizations that its person administers, and in no other', () => {
			it.each(CHANGES)(
				'$name for the owner of another organization, for the people the directory lists in no admin role, for one that it lists nowhere, and in an organization that nobody knows, alike, and changes nothing',
				async (change) => {
					const before = await readEverything();
					const strangers = [GUS, HARRIET, MOE, MIA, ROB, DANA, makeAddress('nobody', 'acme')];

					for (const actor of strangers) {
						await expectSample(
							'refusal-forbidden',
							await callTwakePro(
								actor,
								change.method,
								`/organizations/acme${change.path(pendingConnection)}`,
								change.body
							)
						);
					}
					for (const id of ['nowhere', '-nowhere', 'now%20here']) {
						await expectSample(
							'refusal-forbidden',
							await callTwakePro(
								OLGA,
								change.method,
								`/organizations/${id}${change.path(pendingConnection)}`,
								change.body
							)
						);
					}
					// The owner of Acme changes Globex's and Hooli's no more.
					for (const organization of ['globex', 'hooli']) {
						await expectSample(
							'refusal-forbidden',
							await callTwakePro(
								OLGA,
								change.method,
								`/organizations/${organization}${change.path(pendingConnection)}`,
								change.body
							)
						);
					}
					expect(await readEverything()).toEqual(before);
				}
			);

			it.each(CHANGES)(
				'$name for a person it does not know yet, while the directory does not answer, tells that it cannot tell, and changes nothing',
				async (change) => {
					const before = await readEverything();
					directory.setAvailable(false);

					const answer = await callTwakePro(
						`${randomUUID()}@acme.example.com`,
						change.method,
						`/organizations/acme${change.path(pendingConnection)}`,
						change.body
					);

					await expectSample('refusal-directory-unavailable', answer);
					directory.setAvailable(true);
					expect(await readEverything()).toEqual(before);
				}
			);

			it.each(CHANGES)(
				'$name for a call that names nobody, or whose name is no address, tells so, and changes nothing',
				async (change) => {
					const before = await readEverything();
					const path = `/twake-pro/organizations/acme${change.path(pendingConnection)}`;

					for (const { actor } of UNUSABLE_ACTORS) {
						const answer = await callApplication(platform, path, {
							token: TWAKE_PRO_TOKEN,
							method: change.method,
							...(actor === undefined ? {} : { actor }),
							...(change.body === undefined ? {} : { body: change.body })
						});
						await expectSample('refusal-actor-required', answer);
					}
					expect(await readEverything()).toEqual(before);
				}
			);

			it('creates no bridge and deletes none, whoever it names and whatever it asks', async () => {
				const before = await readEverything();
				const values = {
					serverName: 'vandelay.example.com',
					homeserverUrl: homeserver.url,
					twakeChatUrl: 'https://chat.vandelay.example.com'
				};

				for (const [organization, actor] of [
					['vandelay', VAL],
					['acme', OLGA],
					['acme', ADAM]
				] as const) {
					await expectSample(
						'refusal-not-found',
						await callTwakePro(actor, 'POST', `/organizations/${organization}/bridge`, values)
					);
					await expectSample(
						'refusal-not-found',
						await callTwakePro(actor, 'DELETE', `/organizations/${organization}/bridge`)
					);
				}
				await expectSample(
					'refusal-not-found',
					await callTwakePro(VAL, 'POST', '/organizations', values)
				);
				expect(await readEverything()).toEqual(before);
			});
		});

		describe('the agreement', () => {
			const readAgreement = (actor: string, organization: OrganizationName) =>
				callTwakePro(actor, 'GET', `/organizations/${organization}/agreement`);
			const accept = (body: unknown) =>
				callTwakePro(GUS, 'POST', '/organizations/globex/agreement', body);

			it('gives the text to accept in its two languages, what LINAGORA recorded of a signature on paper, and nothing for an organization without a bridge', async () => {
				await expectSample('twake-pro-agreement-to-accept', await readAgreement(GUS, 'globex'));
				await expectSample('twake-pro-agreement-on-paper', await readAgreement(OLGA, 'acme'));
				await expectSample('twake-pro-agreement-none', await readAgreement(VAL, 'vandelay'));
			});

			it('gives no connection URL without it, and records the refusal', async () => {
				const before = await countRecords();

				await expectSample(
					'refusal-agreement-required',
					await callTwakePro(GUS, 'POST', '/organizations/globex/connections', { role: 'partner' })
				);

				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'agreement required', ...asTwakePro(GUS) }
				]);
				expect(await listPendingConnections('globex')).toEqual([]);
			});

			it('takes no acceptance without its two boxes, a position, and the text that is the platform’s, and records the refusals, which say the same, once', async () => {
				const before = await countRecords();
				const { hasRead, mayCommit, position, ...text } = ACCEPTANCE;
				const refused = [
					undefined,
					{},
					{ ...text, position, hasRead },
					{ ...text, position, mayCommit },
					{ ...ACCEPTANCE, hasRead: false },
					{ ...ACCEPTANCE, mayCommit: false },
					{ ...text, hasRead, mayCommit },
					{ ...ACCEPTANCE, position: '  ' },
					{ ...ACCEPTANCE, position: 'Directrice\ndes systèmes' },
					{ ...ACCEPTANCE, position: 'x'.repeat(201) },
					{ ...ACCEPTANCE, language: 'de' },
					{ ...ACCEPTANCE, note: 'x' }
				];

				for (const body of refused) await expectSample('refusal-invalid', await accept(body));
				await expectSample(
					'refusal-agreement-other-version',
					await accept({ ...ACCEPTANCE, version: '2026-01-01' })
				);
				await expectSample(
					'refusal-not-found',
					await callTwakePro(VAL, 'POST', '/organizations/vandelay/agreement', ACCEPTANCE)
				);

				// The refusals of one person say the same to the trace, whatever the body was wrong with.
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'agreement.accept', outcome: 'invalid', ...asTwakePro(GUS) },
					{ action: 'agreement.accept', outcome: 'not found', ...asTwakePro(VAL) }
				]);
				await expectSample('twake-pro-agreement-to-accept', await readAgreement(GUS, 'globex'));
			});

			it('is accepted once, in the name of its person, who reads it again as it was, and may then ask for a URL', async () => {
				const before = await countRecords();

				const accepted = await accept(ACCEPTANCE);
				await expectSample('twake-pro-agreement-accepted', accepted, { instants: SAMPLE_INSTANTS });
				await expectSample(
					'refusal-agreement-exists',
					await accept({ ...ACCEPTANCE, position: 'Someone else' })
				);
				const asked = await callTwakePro(GUS, 'POST', '/organizations/globex/connections', {
					role: 'partner'
				});

				const read = await readAgreement(GUS, 'globex');
				expect(read.status).toBe(200);
				expect(read.body).toEqual(accepted.body);
				expect(asked.status).toBe(201);
				const { connection } = asked.body as Asked;
				addUrlCanary(connection.url);
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'agreement.accept', outcome: 'done', ...asTwakePro(GUS) },
					{ action: 'agreement.accept', outcome: 'exists', ...asTwakePro(GUS) },
					{ action: 'connection.ask', outcome: 'done', ...asTwakePro(GUS) }
				]);
				await callTwakePro(GUS, 'DELETE', `/organizations/globex/connections/${connection.id}`);
			});
		});

		describe('the connection URLs', () => {
			it('asks for a URL in the name of its person, who stays its author', async () => {
				const before = await countRecords();

				const answer = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					role: 'partner'
				});

				const { connection } = answer.body as Asked;
				addUrlCanary(connection.url);
				await expectSample(
					'twake-pro-connection-asked',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.acme, [
						[connection.id, SAMPLE_CONNECTION_ID],
						[connection.url, SAMPLE_CONNECTION_URL]
					])
				);
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'done', ...asTwakePro(OLGA) }
				]);
				// The URL keeps the whole author of its ask, which the use of the URL is recorded under.
				expect(await fetchStoredConnectionAuthor(platform.databaseUrl, connection.id)).toEqual(
					asTwakePro(OLGA)
				);
				askedConnection = connection.id;
				askedUrl = connection.url;
			});

			it('revokes a URL in the name of its person, an admin who is not the owner, whose address is in lowercase in the record whatever the call wrote', async () => {
				const before = await countRecords();

				const answer = await callApplication(
					platform,
					`/twake-pro/organizations/acme/connections/${askedConnection}`,
					{
						token: TWAKE_PRO_TOKEN,
						actor: encodeURIComponent(ADAM.toUpperCase()),
						method: 'DELETE'
					}
				);

				await expectSample(
					'twake-pro-connection-revoked',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.acme, [[askedConnection, SAMPLE_CONNECTION_ID]])
				);
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.revoke', outcome: 'done', ...asTwakePro(ADAM) }
				]);
			});

			it('records an attempt through a URL under the person who asked for it, and not under the one who revoked it', async () => {
				const before = await countRecords();

				const opened = await visit(askedUrl);

				// The URL was revoked by Adam, and its page says so.
				expect(opened.status).toBe(410);
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.use', outcome: 'failed', ...asTwakePro(OLGA) }
				]);
			});

			it('refuses a URL that cannot be asked for, and records the refusals under the person who made them, those that say the same once', async () => {
				const before = await countRecords();
				const asking = (actor: string, organization: OrganizationName, body: unknown) => ({
					actor,
					organization,
					method: 'POST',
					path: '/connections',
					body
				});
				const refusals = [
					// A home tenant's URL for a bridge that has one, one for a bridge that is being deleted, and
					// one for an organization that has no bridge.
					{ ...asking(OLGA, 'acme', { role: 'home' }), sample: 'refusal-home-tenant-exists' },
					{ ...asking(HARRIET, 'hooli', { role: 'partner' }), sample: 'refusal-not-running' },
					{ ...asking(VAL, 'vandelay', { role: 'partner' }), sample: 'refusal-not-found' },
					// A body that asks for no role, for one that is none, and one that adds a key.
					{ ...asking(OLGA, 'acme', {}), sample: 'refusal-invalid' },
					{ ...asking(OLGA, 'acme', { role: 'tenant' }), sample: 'refusal-invalid' },
					{ ...asking(OLGA, 'acme', { role: 'partner', note: 'x' }), sample: 'refusal-invalid' },
					{ ...asking(OLGA, 'acme', undefined), sample: 'refusal-invalid' }
				];

				for (const { actor, organization, method, path, body, sample } of refusals) {
					await expectSample(
						sample,
						await callTwakePro(actor, method, `/organizations/${organization}${path}`, body)
					);
				}

				// The four bodies that ask for no connection say the same to the trace: Olga's record of them is one.
				expect((await readRecordsSince(before)).map(readAuthor)).toEqual(
					[OLGA, HARRIET, VAL, OLGA].map((actor) => asTwakePro(actor))
				);
				expect(await listPendingConnections('acme')).toEqual([pendingConnection]);
			});

			it('asks for a URL that gives people access, each at the address of their entry, at the directory’s or at the one that the call gives, names them in the trace, and leaves the allowlist as it is', async () => {
				const acme = getBridgeId('acme');
				const before = await readBridge('acme');

				const answer = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					role: 'partner',
					people: [
						{ matrixUserId: '@adam:acme.example.com' },
						{ matrixUserId: '@rob:acme.example.com' },
						{ matrixUserId: '@nora:acme.example.com', email: NORA_ELSEWHERE }
					]
				});

				const { connection } = answer.body as Asked;
				addUrlCanary(connection.url);
				await expectSample(
					'twake-pro-connection-asked-with-people',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.acme, [
						[connection.id, SAMPLE_CONNECTION_ID],
						[connection.url, SAMPLE_CONNECTION_URL]
					])
				);
				const pending = (await platform.callApi('GET', `/bridges/${acme}/connections`)).body as {
					connections: { id: string; people: unknown }[];
				};
				expect(pending.connections.find(({ id }) => id === connection.id)?.people).toEqual([
					{ matrixUserId: '@adam:acme.example.com', email: ADAM },
					{ matrixUserId: '@rob:acme.example.com', email: ROB },
					{ matrixUserId: '@nora:acme.example.com', email: NORA_ELSEWHERE }
				]);
				// Nobody has access before the tenant connects.
				expect(await readBridge('acme')).toEqual(before);
				// The trace names them by their Matrix accounts, and tells none of their addresses.
				const [record] = (
					(await platform.callApi('GET', '/trace?organization=acme&limit=1')).body as {
						records: { action: string; outcome: string; targets: unknown }[];
					}
				).records;
				expect(record).toMatchObject({ action: 'connection.ask', outcome: 'done' });
				expect(record?.targets).toEqual([
					{ kind: 'bridge', id: acme, change: null },
					{ kind: 'matrix-user', id: '@adam:acme.example.com', change: null },
					{ kind: 'matrix-user', id: '@rob:acme.example.com', change: null },
					{ kind: 'matrix-user', id: '@nora:acme.example.com', change: null },
					{ kind: 'connection', id: connection.id, change: 'added' }
				]);

				await callTwakePro(OLGA, 'DELETE', `/organizations/acme/connections/${connection.id}`);
				expect(await listPendingConnections('acme')).toEqual([pendingConnection]);
			});

			it('gives no URL for people whom the bridge would not take on its allowlist or whom the directory does not list, says for whom, and records the refusals, which say the same, once', async () => {
				const before = await countRecords();
				// Adam asks, whom no refusal of the tests before names: Olga's own stand in the trace for the kind of ask.
				const ask = (body: unknown): Promise<ApplicationAnswer> =>
					callTwakePro(ADAM, 'POST', '/organizations/acme/connections', body);
				const makePerson = (localpart: string, email?: string) => ({
					matrixUserId: `@${localpart}:acme.example.com`,
					...(email === undefined ? {} : { email })
				});

				// Another address than the one of Adam's entry, Adam's address for Rob, and none for Nora.
				await expectSample(
					'refusal-connection-people-invalid',
					await ask({
						role: 'partner',
						people: [
							makePerson('adam', 'adam@stark.example.com'),
							makePerson('rob', ADAM),
							makePerson('nora', 'nora')
						]
					})
				);
				// An account of another server, whose localpart the directory lists here.
				expect(
					await ask({ role: 'partner', people: [{ matrixUserId: '@rob:globex.example.com' }] })
				).toMatchObject({
					status: 400,
					body: {
						error: 'invalid',
						issues: [{ matrixUserId: '@rob:globex.example.com', code: 'foreign account' }]
					}
				});
				// Mia is on the allowlist, and Ghost is nobody's.
				await expectSample(
					'refusal-connection-people-not-listed',
					await ask({ role: 'partner', people: [makePerson('mia'), makePerson('ghost')] })
				);
				// A body that is not one: a mistyped key, more people than an ask takes, and people for an update
				// URL, whose session applies the allowlist.
				for (const body of [
					{ role: 'partner', people: [{ ...makePerson('rob'), mail: ROB }] },
					{ role: 'partner', people: Array.from({ length: 101 }, () => makePerson('adam')) },
					{ tenantId: STARK.id, people: [makePerson('adam')] }
				]) {
					await expectSample('refusal-invalid', await ask(body));
				}

				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'invalid', ...asTwakePro(ADAM) }
				]);
				expect(await listPendingConnections('acme')).toEqual([pendingConnection]);
			});

			it('gives a URL for people who are on the allowlist while the directory does not answer, and none for another person, and records which step stopped it', async () => {
				directory.setAvailable(false);
				const before = await countRecords();

				const given = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					role: 'partner',
					people: [{ matrixUserId: '@adam:acme.example.com' }]
				});
				const refused = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					role: 'partner',
					people: [
						{ matrixUserId: '@adam:acme.example.com' },
						{ matrixUserId: `@${randomUUID()}:acme.example.com` }
					]
				});

				directory.setAvailable(true);
				expect(given.status).toBe(201);
				const { connection } = given.body as Asked;
				addUrlCanary(connection.url);
				await expectSample('refusal-directory-unavailable', refused);
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'done', ...asTwakePro(OLGA) },
					{ action: 'connection.ask', outcome: 'failed', ...asTwakePro(OLGA) }
				]);
				const { records } = (await platform.callApi('GET', '/trace?organization=acme&limit=1'))
					.body as { records: unknown[] };
				expect(records).toEqual([expect.objectContaining({ step: 'directory' })]);
				await callTwakePro(OLGA, 'DELETE', `/organizations/acme/connections/${connection.id}`);
				expect(await listPendingConnections('acme')).toEqual([pendingConnection]);
			});

			it('refuses to revoke a URL that nobody asked for, and one that cannot be revoked, with the reason its page gives', async () => {
				const asked = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					role: 'partner'
				});
				const { connection } = asked.body as Asked;
				addUrlCanary(connection.url);
				// A tenant admin connected their tenant through it, which no call of an application does.
				await markConnectionUsed(platform.databaseUrl, connection.id, STARK.id);
				const revoke = (id: string): Promise<ApplicationAnswer> =>
					callTwakePro(OLGA, 'DELETE', `/organizations/acme/connections/${id}`);

				await expectSample('refusal-connection-spent', await revoke(connection.id));
				expect(await revoke(askedConnection)).toEqual(
					expect.objectContaining({ status: 409, body: { error: 'revoked' } })
				);
				await expectSample('refusal-not-found', await revoke(randomUUID()));
				await expectSample('refusal-not-found', await revoke('not-an-id'));
			});

			it('asks for an update URL for a tenant that a session set up, lists it with the connection URLs, records it with its tenant, and revokes it in the name of its person', async () => {
				const acme = getBridgeId('acme');
				await saveTenantSetup(platform.databaseUrl, acme, STARK.id, {
					state: 'done',
					failedStep: null
				});
				const before = await countRecords();

				const asked = await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
					tenantId: STARK.id
				});
				const { connection } = asked.body as Asked;
				addUrlCanary(connection.url);
				const listed = (
					(await platform.callApi('GET', `/bridges/${acme}/connections`)).body as {
						connections: { id: string; role: string; tenantId: string | null }[];
					}
				).connections.find(({ id }) => id === connection.id);
				const revoked = await callTwakePro(
					ADAM,
					'DELETE',
					`/organizations/acme/connections/${connection.id}`
				);

				const masks = makeMasks(SAMPLE_HOMESERVERS.acme, [
					[connection.id, SAMPLE_CONNECTION_ID],
					[connection.url, SAMPLE_CONNECTION_URL]
				]);
				await expectSample('twake-pro-update-asked', asked, masks);
				await expectSample('twake-pro-update-revoked', revoked, masks);
				expect(listed).toMatchObject({ role: 'partner', tenantId: STARK.id });
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'done', ...asTwakePro(OLGA) },
					{ action: 'connection.revoke', outcome: 'done', ...asTwakePro(ADAM) }
				]);
				// Each record names the tenant that the URL is for, which a connection URL's does not.
				const records = (
					(await platform.callApi('GET', '/trace?organization=acme&limit=2')).body as {
						records: { action: string; targets: { kind: string; id: string }[] }[];
					}
				).records;
				for (const { targets } of records) {
					expect(targets).toContainEqual(expect.objectContaining({ kind: 'tenant', id: STARK.id }));
				}
				// The tenant is set up by hand again for the changes that follow.
				await removeTenantSetup(platform.databaseUrl, acme, STARK.id);
			});

			it('refuses an update URL for a tenant that no session set up, and for one that the bridge does not hold, and records the refusals that the trace does not hold', async () => {
				const before = await countRecords();
				const ask = (tenantId: string): Promise<ApplicationAnswer> =>
					callTwakePro(OLGA, 'POST', '/organizations/acme/connections', { tenantId });

				// Acme's home tenant was set up by hand: no session recorded what was done in it.
				await expectSample('refusal-tenant-by-hand', await ask(ACME_HOME.id));
				await expectSample('refusal-tenant-not-found', await ask(randomUUID()));
				await expectSample(
					'refusal-invalid',
					await callTwakePro(OLGA, 'POST', '/organizations/acme/connections', {
						role: 'partner',
						tenantId: STARK.id
					})
				);

				// Olga's refusal of a body that asks for nothing is one that the trace holds from an earlier test.
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'connection.ask', outcome: 'by hand', ...asTwakePro(OLGA) },
					{ action: 'connection.ask', outcome: 'not found', ...asTwakePro(OLGA) }
				]);
				expect(await listPendingConnections('acme')).toEqual([pendingConnection]);
			});
		});

		describe('the allowlist', () => {
			const entry = (localpart: string): string => makeAllowlistPath('acme', localpart);

			it('adds a person the directory lists with the defaults, applies it by starting the bridge again, and tells once that it changed, and then that nothing did', async () => {
				const before = await countRecords();
				const starts = platform.findBridgeStarts(getBridgeId('acme')).length;
				const sent = Date.now();

				const added = await callTwakePro(OLGA, 'PUT', entry('rob'), {});
				const again = await callTwakePro(OLGA, 'PUT', entry('rob'), {});

				const masks = makeMasks(SAMPLE_HOMESERVERS.acme);
				await expectSample('twake-pro-allowlist-changed', added, masks);
				await expectSample('twake-pro-allowlist-unchanged', again, masks);
				// Answered once the bridge runs with the new allowlist, so that the time is when it applies it.
				const { appliedAt } = added.body as { appliedAt: string };
				expect(Date.parse(appliedAt)).toBeGreaterThanOrEqual(sent);
				expect(platform.findBridgeStarts(getBridgeId('acme'))).toHaveLength(starts + 1);
				expect((await readBridge('acme')).allowlist).toContainEqual({
					matrixUserId: '@rob:acme.example.com',
					email: ROB,
					tenants: [ACME_HOME.name, STARK.name]
				});
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'allowlist.set', outcome: 'done', ...asTwakePro(OLGA) },
					{ action: 'allowlist.set', outcome: 'done', ...asTwakePro(OLGA) }
				]);
			}, 120_000);

			it('refuses what the bridge would refuse, a person the directory does not list, and a body that is no entry, and leaves the bridge as it is', async () => {
				const records = await countRecords();
				const bridge = await readBridge('acme');
				const starts = platform.findBridgeStarts(bridge.id).length;

				// Rob's entry is on the allowlist since the change before, and Adam's address is another's.
				const taken = await callTwakePro(OLGA, 'PUT', entry('rob'), { email: ADAM });
				const malformed = await callTwakePro(OLGA, 'PUT', entry('rob'), { colour: 'red' });
				const unlisted = await callTwakePro(OLGA, 'PUT', entry('ghost'), {});
				const absent = await callTwakePro(OLGA, 'DELETE', entry('ghost'));

				await expectSample('refusal-allowlist-invalid', taken);
				expect(malformed).toMatchObject({
					status: 400,
					body: { error: 'invalid', issues: [{ code: 'malformed' }] }
				});
				await expectSample('refusal-allowlist-not-listed', unlisted);
				await expectSample('refusal-not-found', absent);
				// Three refusals of an entry say the same to the trace, and the fourth, an entry that is not there, says another.
				expect((await readRecordsSince(records)).map(readAuthor)).toEqual([
					asTwakePro(OLGA),
					asTwakePro(OLGA)
				]);
				expect(await readBridge('acme')).toEqual(bridge);
				expect(platform.findBridgeStarts(bridge.id)).toHaveLength(starts);
			});

			it('refuses to add a person while the directory does not answer, since it cannot tell that the person is listed', async () => {
				directory.setAvailable(false);

				const answer = await callTwakePro(OLGA, 'PUT', entry('moe'), {});

				await expectSample('refusal-directory-unavailable', answer);
			});

			it('takes a person off the allowlist, applies it by starting the bridge again, and records it', async () => {
				const before = await countRecords();

				const answer = await callTwakePro(ADAM, 'DELETE', entry('rob'));

				await expectSample(
					'twake-pro-allowlist-changed',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.acme)
				);
				expect(
					(await readBridge('acme')).allowlist.map(({ matrixUserId }) => matrixUserId)
				).not.toContain('@rob:acme.example.com');
				expect(await readRecordsSince(before)).toEqual([
					{ action: 'allowlist.set', outcome: 'done', ...asTwakePro(ADAM) }
				]);
			}, 120_000);
		});

		describe('the tenants', () => {
			const tenant = (organization: OrganizationName, id: string): string =>
				`/organizations/${organization}/tenants/${id}`;

			it('refuses a correction that the bridge would refuse, with what is wrong with each value, and leaves the tenants as they are', async () => {
				const records = await countRecords();
				const bridge = await readBridge('acme');
				const correction = { name: 'Stark Industries', emailDomains: ['stark.example.com'] };

				const invalid = await callTwakePro(OLGA, 'PUT', tenant('acme', STARK.id), {
					name: '',
					emailDomains: ['not a domain']
				});
				const taken = await callTwakePro(OLGA, 'PUT', tenant('acme', STARK.id), {
					...correction,
					name: ACME_HOME.name
				});
				const shapeless = await callTwakePro(OLGA, 'PUT', tenant('acme', STARK.id), {
					name: 'Stark Industries'
				});
				const unknown = await callTwakePro(OLGA, 'PUT', tenant('acme', randomUUID()), correction);
				const notAnId = await callTwakePro(OLGA, 'DELETE', tenant('acme', 'not-an-id'));
				const withoutBridge = await callTwakePro(
					VAL,
					'PUT',
					tenant('vandelay', STARK.id),
					correction
				);

				await expectSample('refusal-tenant-invalid', invalid);
				await expectSample('refusal-tenant-name-taken', taken);
				// A body that is not a name and a list of domains has no problem to tell.
				expect(shapeless).toMatchObject({ status: 400, body: { error: 'invalid', issues: [] } });
				for (const refused of [unknown, notAnId, withoutBridge]) {
					await expectSample('refusal-not-found', refused);
				}
				// Olga's refusals of a tenant's correction that say the same are one: a body the bridge would refuse, a
				// tenant it does not hold, and a text that is no id. Val's, in another organization, is another.
				expect((await readRecordsSince(records)).map(readAuthor)).toEqual([
					asTwakePro(OLGA),
					asTwakePro(OLGA),
					asTwakePro(OLGA),
					asTwakePro(VAL)
				]);
				expect(await readBridge('acme')).toEqual(bridge);
			});

			it(
				'corrects a tenant, applies it by starting the bridge again, and answers once the tenants are saved',
				async () => {
					const records = await countRecords();
					const starts = platform.findBridgeStarts(getBridgeId('acme')).length;

					const answer = await callTwakePro(OLGA, 'PUT', tenant('acme', STARK.id), {
						name: 'Stark Industries',
						emailDomains: ['stark.example.com', 'stark-labs.example.com']
					});

					await expectSample(
						'twake-pro-tenant-corrected',
						answer,
						makeMasks(SAMPLE_HOMESERVERS.acme)
					);
					await waitForRecords(records, 1);
					expect(await readRecordsSince(records)).toEqual([
						{ action: 'tenants.set', outcome: 'done', ...asTwakePro(OLGA) }
					]);
					expect(platform.findBridgeStarts(getBridgeId('acme'))).toHaveLength(starts + 1);
					expect((await readBridge('acme')).tenants.partners).toEqual([
						{
							id: STARK.id,
							name: 'Stark Industries',
							emailDomains: ['stark.example.com', 'stark-labs.example.com'],
							setup: 'byHand'
						}
					]);
				},
				START_TIMEOUT_MS
			);

			it(
				'disconnects a partner tenant, whose links end, and starts the bridge again without it, and tells what stays in it: the app, and the guest accounts that its setups made',
				async () => {
					const records = await countRecords();
					// Two guest accounts that a session made in the tenant for the people of the allowlist.
					for (const uid of ['mia', 'noah']) {
						await saveAssignedAccount(
							platform.databaseUrl,
							getBridgeId('acme'),
							STARK.id,
							{
								matrixUserId: `@${uid}:${SAMPLE_HOMESERVERS.acme}`,
								address: `${uid}@elsewhere.example.com`
							},
							{ isCreated: true }
						);
					}

					const answer = await callTwakePro(ADAM, 'DELETE', tenant('acme', STARK.id));

					await expectSample(
						'twake-pro-tenant-disconnected-partner',
						answer,
						makeMasks(SAMPLE_HOMESERVERS.acme)
					);
					await waitForRecords(records, 1);
					expect(await readRecordsSince(records)).toEqual([
						{ action: 'tenants.set', outcome: 'done', ...asTwakePro(ADAM) }
					]);
					expect((await readBridge('acme')).tenants).toEqual({
						home: { ...ACME_HOME, setup: 'byHand' },
						partners: []
					});
					// The records of the accounts stay, as the accounts do: the disconnection touches nothing in the tenant.
					expect(
						(await readTenantAccounts(platform.databaseUrl, getBridgeId('acme')))[STARK.id]
					).toHaveLength(2);
				},
				START_TIMEOUT_MS
			);

			it(
				'answers 502 with the step it stopped at when the links of the home tenant cannot end, saves nothing, and records the failure in the name of its person',
				async () => {
					const records = await countRecords();
					const bridge = await readBridge('globex');
					const starts = platform.findBridgeStarts(getBridgeId('globex')).length;
					// The links cannot be read, and so cannot end, with the bridge's database refusing the
					// platform's connection: the platform sets the password again when it starts the bridge.
					await spoilBridgeDatabasePassword(inject('postgresAdminUrl'), getBridgeId('globex'));

					const answer = await callTwakePro(GUS, 'DELETE', tenant('globex', GLOBEX_HOME.id));

					await expectSample('refusal-tenant-failed', answer);
					expect(await readRecordsSince(records)).toEqual([
						{ action: 'tenants.set', outcome: 'failed', ...asTwakePro(GUS) }
					]);
					expect((await readBridge('globex')).tenants).toEqual(bridge.tenants);
					await waitUntil(
						async () => platform.findBridgeStarts(getBridgeId('globex')).length > starts,
						'the bridge to start again with the tenants it had',
						{ timeoutMs: START_TIMEOUT_MS }
					);
				},
				START_TIMEOUT_MS
			);

			it(
				'answers once the tenants are saved, while the control plane holds the update that follows the loss of the home tenant, and records the change once it ended',
				async () => {
					const records = await countRecords();

					const { answer, during, recordedDuring } = await callWhileUpdateHeld(
						() => callTwakePro(GUS, 'DELETE', tenant('globex', GLOBEX_HOME.id)),
						'globex',
						records
					);

					await expectSample(
						'twake-pro-tenant-disconnected-home',
						answer,
						makeMasks(SAMPLE_HOMESERVERS.acme)
					);
					expect(during).toMatchObject({
						state: 'waiting for its home tenant',
						tenants: { partners: [{ id: STARK.id }] }
					});
					expect(during.tenants.home ?? null).toBeNull();
					expect(recordedDuring).toBe(0);
					await waitForRecords(records, 1);
					expect(await readRecordsSince(records)).toEqual([
						{ action: 'tenants.set', outcome: 'done', ...asTwakePro(GUS) }
					]);
					expect(await readBridge('globex')).toMatchObject({
						state: 'waiting for its home tenant',
						failedStep: null
					});
				},
				START_TIMEOUT_MS
			);

			it('refuses a change that the bridge cannot take now, as it is being created or waits for its home tenant', async () => {
				const bridge = await readBridge('initech');

				const answer = await callTwakePro(IAN, 'PUT', tenant('initech', INITECH_HOME.id), {
					name: 'Initech Home',
					emailDomains: ['initech.example.com']
				});
				const waiting = await callTwakePro(GUS, 'PUT', makeAllowlistPath('globex', 'gus'), {});

				await expectSample('refusal-not-running', answer);
				await expectSample('refusal-allowlist-not-running', waiting);
				expect(await readBridge('initech')).toEqual(bridge);
			});
		});

		// Last of the changes of Acme: the bridge is left without a process that runs, until the platform
		// starts it again.
		describe('when the bridge does not start again with a change', () => {
			it(
				'answers 502 with the step it stopped at, and that the allowlist is saved, and records the change as failed in the name of its person',
				async () => {
					const records = await countRecords();
					const databaseUrl = new URL(inject('postgresAdminUrl'));
					databaseUrl.pathname = `/teamsconnect_${getBridgeId('acme')}`;
					// The bridge's database refuses its connections, as one that is down would.
					const allowConnections = await refuseConnections(
						inject('postgresAdminUrl'),
						databaseUrl.href
					);
					let answer: ApplicationAnswer;
					try {
						answer = await callTwakePro(OLGA, 'PUT', makeAllowlistPath('acme', 'moe'), {});
					} finally {
						await allowConnections();
					}

					await expectSample('refusal-allowlist-failed', answer);
					expect(
						(await readBridge('acme')).allowlist.map(({ matrixUserId }) => matrixUserId)
					).toContain('@moe:acme.example.com');
					expect(await readRecordsSince(records)).toEqual([
						{ action: 'allowlist.set', outcome: 'failed', ...asTwakePro(OLGA) }
					]);
				},
				START_TIMEOUT_MS
			);
		});
	});

	// After Twake Pro, whose tests need Initech's bridge as its creation left it.
	describe('the Twake dashboard resumes a creation that did not end', () => {
		it(
			'answers 202 once its request is saved, with the bridge as it goes on and in the language it is asked in, while the control plane holds the update that registers it, and records the creation once it ended',
			async () => {
				const records = await countRecords();
				const stopped = await readBridge('initech');
				expect(stopped).toMatchObject({
					state: 'creating',
					failedStep: 'registrations',
					language: 'fr'
				});

				const { answer, during, recordedDuring } = await callWhileUpdateHeld(
					() =>
						callDashboard(PAULA, 'POST', '/organizations/initech/bridge', {
							...makeCreationValues('initech'),
							language: 'ru'
						}),
					'initech',
					records
				);

				await expectSample(
					'dashboard-bridge-creation-started',
					answer,
					makeMasks(SAMPLE_HOMESERVERS.initech)
				);
				// The failure of the attempt before is told no more: a creation goes on.
				expect(during).toMatchObject({ state: 'creating', failedStep: null, language: 'ru' });
				expect(recordedDuring).toBe(0);
				await waitForRecords(records, 1);
				expect(await readRecordsSince(records)).toEqual([
					{ action: 'bridge.create', outcome: 'done', ...asDashboard(PAULA) }
				]);
				expect(await readBridge('initech')).toMatchObject({
					state: 'running',
					failedStep: null,
					language: 'ru'
				});
			},
			START_TIMEOUT_MS
		);

		it("tells the person of a record that the Twake dashboard made by their address alone in the admin API's trace", async () => {
			const answer = await platform.callApi('GET', '/trace?organization=initech&limit=1');

			expect(answer.status).toBe(200);
			expect((answer.body as { records: unknown[] }).records).toEqual([
				expect.objectContaining({
					action: 'bridge.create',
					outcome: 'done',
					author: { kind: 'person', subject: null, email: PAULA }
				})
			]);
		});
	});

	it('has compared every sample of the changes with the answer of the platform', async () => {
		expect(listComparedSamplesOf('changes')).toEqual(await listSamplesOf('changes'));
	});
});
