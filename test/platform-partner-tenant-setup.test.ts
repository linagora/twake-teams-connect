import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { INVITE_SCOPE, listSessionScopes } from '../src/platform/connections/setup-microsoft.js';
import { SIGN_IN_SCOPES } from '../src/product/port.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, makeSubmissionUrl, readForm, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import {
	answerOnboardingApp,
	followSetupPage,
	followToPlatform,
	tenantAdminBrowser
} from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeLdapRest,
	type FakeLdapRest,
	type FakeOrganization,
	type FakeUser
} from './harness/fake-ldap-rest.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { LANGUAGES } from './harness/languages.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { readSetupPeople, readTenantAccounts, setBridgeAllowlist } from './harness/postgres.js';
import { makePersonLine, makeStepLine as makeSetupStepLine } from './harness/setup-page.js';
import { waitForValue } from './harness/wait.js';

const ORGANIZATION = 'org-partner-setup';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
// A second organization, which a partner tenant of the first connects to as well: its session is the
// second that the tenant meets.
const SECOND_ORGANIZATION = 'org-partner-setup-again';
const SECOND_SERVER_NAME = `${SECOND_ORGANIZATION}.example.com`;
// A third, whose bridge its organization removes while a setup runs.
const THIRD_ORGANIZATION = 'org-partner-setup-removed';
const THIRD_SERVER_NAME = `${THIRD_ORGANIZATION}.example.com`;

function makeTenant(name: string, domain: string) {
	return {
		id: randomUUID(),
		name,
		verifiedDomains: [domain],
		domain,
		admin: `admin@${domain}`,
		// An account of the tenant that no entry of the allowlist names.
		bystander: `bystander@${domain}`
	};
}

// The partner tenants, each in a case of its own, and the addresses that its people carry in it.
const FABRIKAM = makeTenant('Fabrikam Partners', 'fabrikam.test'); // every case goes through
const TAILWIND = makeTenant('Tailwind Partners', 'tailwind.test'); // people left for their address
const WINGTIP = makeTenant('Wingtip Partners', 'wingtip.test'); // the guest invite settings refuse
const LITWARE = makeTenant('Litware Partners', 'litware.test'); // the cross-tenant settings refuse
const ADATUM = makeTenant('Adatum Partners', 'adatum.test'); // the directory does not answer
const ALPINE = makeTenant('Alpine Partners', 'alpine.test'); // Microsoft refuses a lookup of the accounts
const BRIGHT = makeTenant('Bright Partners', 'bright.test'); // an account carries an address besides its mail
const ZENITH = makeTenant('Zenith Partners', 'zenith.test'); // its organization removes the bridge

interface Person {
	readonly uid: string;
	readonly name: string;
	readonly address: string;
	readonly tenant: string;
}

function makePerson(uid: string, name: string, address: string, tenant: string): Person {
	return { uid, name, address, tenant };
}

const OTHER = 'elsewhere.test';
// Fabrikam: invited under a name; an existing guest account; a member's account of the tenant's own
// domain; a person whom the directory does not list.
const ADA = makePerson('ada', 'Ada King-Lovelace', `ada@${OTHER}`, FABRIKAM.name);
const GRACE = makePerson('grace', 'Grace Brewster Hopper', `grace@${OTHER}`, FABRIKAM.name);
const ALAN = makePerson('alan', 'Alan Mathison Turing', `alan@${FABRIKAM.domain}`, FABRIKAM.name);
const LINUS = makePerson('linus', 'Linus Carl Pauling', `linus@${OTHER}`, FABRIKAM.name);
// Tailwind: one invited; one at the tenant's own domain whom no account carries; one whom a member and
// a guest account carry; one whose address Microsoft does not accept for a guest account.
const IRIS = makePerson('iris', 'Iris Shun-Ru Chang', `iris@${OTHER}`, TAILWIND.name);
const HEDY = makePerson('hedy', 'Hedy Kiesler Lamarr', `hedy@${TAILWIND.domain}`, TAILWIND.name);
const DENNIS = makePerson('dennis', 'Dennis MacAlistair Ritchie', `dennis@${OTHER}`, TAILWIND.name);
const TRIXIE = makePerson('trixie', 'Trixie Belden-Wells', `trixie+news@${OTHER}`, TAILWIND.name);
// Wingtip: two whom its settings keep from inviting, one who has an account already.
const JOAN = makePerson('joan', 'Joan Elisabeth Clarke', `joan@${OTHER}`, WINGTIP.name);
const KAY = makePerson('kay', 'Kathleen McNulty Mauchly', `kay@${OTHER}`, WINGTIP.name);
const LEE = makePerson('lee', 'Lee Segal-Finkelstein', `lee@${OTHER}`, WINGTIP.name);
const MARY = makePerson('mary', 'Mary Winston Jackson', `mary@${OTHER}`, LITWARE.name);
const NED = makePerson('ned', 'Ned Kahn-Rosenthal', `ned@${OTHER}`, ADATUM.name);
// Alpine: one whose guest account exists, and who may have a link, and one who has none.
const OLIVE = makePerson('olive', 'Olive Branch-Walker', `olive@${OTHER}`, ALPINE.name);
const PAT = makePerson('pat', 'Pat Ferguson-Lindqvist', `pat@${OTHER}`, ALPINE.name);
// Bright: one whose guest account carries the address besides its mail.
const BEA = makePerson('bea', 'Beatrix Potter-Hale', `bea@${OTHER}`, BRIGHT.name);
// Zenith: two to invite and one left at the tenant's own domain.
const RUTH = makePerson('ruth', 'Ruth Bader-Lowell', `ruth@${OTHER}`, ZENITH.name);
const SARA = makePerson('sara', 'Sara Lee-Hamilton', `sara@${OTHER}`, ZENITH.name);
const ZOE = makePerson('zoe', 'Zoe Zenith-Marsh', `zoe.zenith@${ZENITH.domain}`, ZENITH.name);

const PEOPLE = [
	ADA,
	GRACE,
	ALAN,
	LINUS,
	IRIS,
	HEDY,
	DENNIS,
	TRIXIE,
	JOAN,
	KAY,
	LEE,
	MARY,
	NED,
	OLIVE,
	PAT,
	BEA,
	RUTH,
	SARA,
	ZOE
];
// Linus is in the allowlist and in no directory.
const LISTED = PEOPLE.filter((person) => person !== LINUS);

function makeMatrixUserId(person: Person, serverName: string = SERVER_NAME): string {
	return `@${person.uid}:${serverName}`;
}

// A bridge of the platform, by its id and the name of its homeserver.
interface Bridge {
	readonly id: string;
	readonly serverName: string;
}

function makeDirectoryUser(person: Person): FakeUser {
	return {
		uid: person.uid,
		displayName: person.name,
		mail: `${person.uid}@twake.example.com`,
		role: 'member'
	};
}

const DIRECTORY: readonly FakeOrganization[] = [
	{
		id: ORGANIZATION,
		name: 'Partner Setup Organization',
		domain: SERVER_NAME,
		users: LISTED.map(makeDirectoryUser)
	}
];

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
}

const fr = CATALOGUES.fr.connection;

function readLocation(page: Page): URL {
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

// The state of a step on the page that follows a session, as the page words it.
function makeStepLine(
	language: keyof typeof CATALOGUES,
	step: keyof typeof fr.setup.progress.steps,
	state: keyof typeof fr.setup.progress.states
): string {
	return makeSetupStepLine(language, step, state);
}

// What a session came to: the page it ended on, and where that page is.
interface Session {
	readonly authorize: URL;
	readonly page: Page;
	readonly pageUrl: URL;
	readonly owner: Browser;
}

describe("the platform sets a partner tenant up, invites the guest accounts of its allowlist's people and assigns them", () => {
	let homeserver: FakeHomeserver;
	let directory: FakeLdapRest;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let secondBridgeId = '';
	let thirdBridgeId = '';
	// The accounts that exist in a tenant before its session, by address.
	const accountIds = new Map<string, string>();

	const readRecords = async (organization: string): Promise<TracedRecord[]> => {
		const page = await platform.callApi('GET', `/trace?organization=${organization}&limit=200`);
		return (page.body as { records: TracedRecord[] }).records.reverse();
	};
	const readSetupRecord = async (
		tenantId: string,
		organization: string = ORGANIZATION
	): Promise<TracedRecord | undefined> =>
		(await readRecords(organization)).find(
			(record) =>
				record.action === 'tenant.setup' &&
				record.targets.some(({ kind, id }) => kind === 'tenant' && id === tenantId)
		);
	const readSetupWord = async (
		tenantId: string,
		forBridge: string = bridgeId
	): Promise<string | undefined> =>
		(
			(await platform.callApi('GET', `/bridges/${forBridge}`)).body as {
				tenants: { partners: { id: string; setup: string }[] };
			}
		).tenants.partners.find(({ id }) => id === tenantId)?.setup;
	const askUrl = async (forBridge: string = bridgeId): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${forBridge}/connections`, {
			role: 'partner'
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	// Every token Microsoft issued, and the codes and states that went through the browser, are
	// canaries: no log line may hold one.
	const hideIssuedTokens = async (...pages: readonly Page[]): Promise<void> => {
		for (const token of await microsoft.control.listIssuedTokens()) {
			platform.logGuard.addCanary(token);
		}
		for (const { location } of pages) {
			for (const name of ['state', 'code']) {
				const value = location?.searchParams.get(name);
				if (value !== null && value !== undefined) platform.logGuard.addCanary(value);
			}
		}
	};
	// The allowlist as the organization has it when the tenant connects: the entries that name it, since
	// a tenant that joins the bridge takes away the entries of the tenants that the bridge does not hold.
	const seedAllowlist = async (
		tenant: ReturnType<typeof makeTenant>,
		bridge: Bridge
	): Promise<void> => {
		await setBridgeAllowlist(
			platform.databaseUrl,
			bridge.id,
			PEOPLE.filter((person) => person.tenant === tenant.name).map((person) => ({
				matrixUserId: makeMatrixUserId(person, bridge.serverName),
				email: person.address,
				tenants: [person.tenant]
			}))
		);
	};
	// The tenant admin goes through the connection URL, and the session follows on its page until it ends,
	// or only until the first answer where it is held.
	const startSession = async (
		tenant: ReturnType<typeof makeTenant>,
		bridge: Bridge = { id: bridgeId, serverName: SERVER_NAME }
	): Promise<{
		readonly authorize: URL;
		readonly pageUrl: URL;
		readonly owner: Browser;
		readonly finish: () => Promise<Session>;
	}> => {
		await seedAllowlist(tenant, bridge);
		const url = await askUrl(bridge.id);
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		const authorize = readLocation(started);
		const callback = await answerOnboardingApp(authorize, tenant.admin, 'accept', owner);
		const answered = await followToPlatform(callback, {}, owner);
		await hideIssuedTokens(started, callback);
		const pageUrl = readLocation(answered);
		platform.logGuard.addCanary(pageUrl.pathname.split('/').at(-1) ?? '');
		return {
			authorize,
			pageUrl,
			owner,
			finish: async () => ({
				authorize,
				pageUrl,
				owner,
				page: await followSetupPage(answered, owner)
			})
		};
	};
	const runSession = async (
		tenant: ReturnType<typeof makeTenant>,
		bridge?: Bridge
	): Promise<Session> => (await startSession(tenant, bridge)).finish();
	// The sign-in of an account to the bridge's own app, at Microsoft's page: what Microsoft says.
	const signInToBridge = async (
		tenantId: string,
		account: string
	): Promise<'signed in' | 'not assigned' | 'other'> => {
		const url = new URL(`/${tenantId}/oauth2/v2.0/authorize`, microsoft.authorityUrl);
		url.search = new URLSearchParams({
			client_id: microsoft.clientId,
			response_type: 'code',
			redirect_uri: `${microsoft.authorityUrl}/signin/callback`,
			scope: SIGN_IN_SCOPES.join(' '),
			state: 'link',
			code_challenge: 'challenge',
			code_challenge_method: 'S256'
		}).toString();
		const form = readForm((await tenantAdminBrowser.visit(url)).html, url);
		const answered = await tenantAdminBrowser.visit(makeSubmissionUrl(form, { login: account }));
		if (answered.location?.searchParams.has('code') === true) return 'signed in';
		return answered.html.includes('not assigned') ? 'not assigned' : 'other';
	};
	const findBridgeApp = async (tenantId: string) =>
		(await microsoft.control.listApplications(tenantId)).find(
			({ appId }) => appId === microsoft.clientId
		);

	beforeAll(async () => {
		directory = await startFakeLdapRest();
		directory.setDirectory(DIRECTORY);
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }],
				[SECOND_ORGANIZATION, { chartVersion: CHART_VERSION, domain: SECOND_SERVER_NAME }],
				[THIRD_ORGANIZATION, { chartVersion: CHART_VERSION, domain: THIRD_SERVER_NAME }]
			])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: {
				...microsoft.platformSettings,
				LDAP_REST_URL: directory.url,
				LDAP_REST_SERVICE_ID: directory.serviceId,
				LDAP_REST_HMAC_SECRET: directory.secret,
				// What the directory said of a person is kept as long as it may be, so that a run on a slow
				// machine reads a person it has listed as before.
				LDAP_REST_CACHE_SECONDS: '300'
			}
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		platform.logGuard.addCanary(directory.secret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		// The addresses and the names of the people are canaries: no log line of the platform holds one.
		for (const person of PEOPLE) {
			platform.logGuard.addCanary(person.address);
			platform.logGuard.addCanary(person.name);
		}
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [FABRIKAM, TAILWIND, WINGTIP, LITWARE, ADATUM, ALPINE, BRIGHT, ZENITH]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
			await microsoft.control.addUser(tenant.id, tenant.admin, 'Member', [], null, true);
			await microsoft.control.addUser(tenant.id, tenant.bystander, 'Member');
			platform.logGuard.addCanary(tenant.admin);
		}
		// What the tenants hold before their sessions: a guest account that carries Grace's address, a
		// member's account that carries Alan's, a member and a guest account that carry Dennis's, and a
		// guest account that carries Lee's.
		accountIds.set(
			GRACE.address,
			await microsoft.control.addUser(FABRIKAM.id, GRACE.address, 'Guest')
		);
		accountIds.set(
			ALAN.address,
			await microsoft.control.addUser(FABRIKAM.id, ALAN.address, 'Member')
		);
		accountIds.set(
			OLIVE.address,
			await microsoft.control.addUser(ALPINE.id, OLIVE.address, 'Guest')
		);
		// Beatrix's guest account carries her address besides its mail, which no lookup finds.
		const beaId = await microsoft.control.addUser(BRIGHT.id, 'bea.old@elsewhere.test', 'Guest');
		await microsoft.control.addAlias(BRIGHT.id, beaId, BEA.address);
		accountIds.set(BEA.address, beaId);
		await microsoft.control.addUser(TAILWIND.id, DENNIS.address, 'Member');
		await microsoft.control.addUser(TAILWIND.id, DENNIS.address, 'Guest');
		accountIds.set(LEE.address, await microsoft.control.addUser(WINGTIP.id, LEE.address, 'Guest'));
		await microsoft.control.blockInvitations(WINGTIP.id, 'guest invite settings');
		await microsoft.control.blockInvitations(LITWARE.id, 'cross-tenant access settings');
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
		const createdAgain = await platform.callApi('POST', '/bridges', {
			organizationId: SECOND_ORGANIZATION,
			serverName: SECOND_SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SECOND_SERVER_NAME}`
		});
		if (createdAgain.status !== 201) {
			throw new Error(`The second creation answered ${createdAgain.status}`);
		}
		secondBridgeId = (createdAgain.body as { id: string }).id;
		await signAgreement(platform, secondBridgeId);
		const createdThird = await platform.callApi('POST', '/bridges', {
			organizationId: THIRD_ORGANIZATION,
			serverName: THIRD_SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${THIRD_SERVER_NAME}`
		});
		if (createdThird.status !== 201) {
			throw new Error(`The third creation answered ${createdThird.status}`);
		}
		thirdBridgeId = (createdThird.body as { id: string }).id;
		await signAgreement(platform, thirdBridgeId);
	}, 300_000);

	afterEach(async () => {
		await microsoft.control.releaseSetupCalls();
		await microsoft.control.clearFaults();
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await homeserver?.close();
		await directory?.close();
		expect(failures).toEqual([]);
	});

	it('follows the session on its page, invites an account for each person whom none carries under their name in the directory, uses the accounts that carry an address, assigns them all, and requires assignment', async () => {
		// Microsoft takes long over the first invitation: the setup stands at that step.
		await microsoft.control.holdSetupCall('invite');

		const session = await startSession(FABRIKAM);

		// A partner tenant's session asks for the right to invite guest accounts, and for none over teams.
		expect(session.authorize.searchParams.get('scope')?.split(' ')).toEqual(
			listSessionScopes('partner')
		);
		expect(session.authorize.searchParams.get('scope')).toContain(INVITE_SCOPE);
		const running = await waitForValue(async () => {
			const page = await session.owner.visit(session.pageUrl);
			return page.html.includes(makeStepLine('fr', 'invitation', 'running')) ? page : null;
		}, 'the page to show the invitations running');
		expect(running.html).toContain('http-equiv="refresh"');
		for (const step of ['application', 'grant'] as const) {
			expect(running.html).toContain(makeStepLine('fr', step, 'done'));
		}
		for (const step of ['assignment', 'requirement', 'cleanup'] as const) {
			expect(running.html).toContain(makeStepLine('fr', step, 'waiting'));
		}
		await microsoft.control.releaseSetupCalls();
		const { page, owner, pageUrl } = await session.finish();

		for (const step of [
			'application',
			'grant',
			'invitation',
			'assignment',
			'requirement',
			'cleanup'
		] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		expect(page.html).toContain(makePageText('fr', fr.setup.done));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(2)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(4, 4)));
		// Nothing is left to do by hand, and nobody is left out.
		for (const text of [
			fr.inviteStep,
			fr.assignGuestsStep,
			fr.assignStep,
			fr.requireAssignmentStep,
			fr.leftIntro,
			fr.script(microsoft.clientId),
			fr.setup.progress.nobody.partner
		]) {
			expect(page.html).not.toContain(makePageText('fr', text));
		}
		expect(page.html).not.toContain(ADA.address);

		// Two invitations were made, at the addresses that no account of the tenant carried, under the
		// name of the directory where it lists the person, with no message of Microsoft's.
		const invitations = await microsoft.control.listInvitations(FABRIKAM.id);
		expect(invitations.map(({ address }) => address).sort()).toEqual(
			[ADA.address, LINUS.address].sort()
		);
		const [inviteOfAda] = invitations.filter(({ address }) => address === ADA.address);
		const [inviteOfLinus] = invitations.filter(({ address }) => address === LINUS.address);
		expect(inviteOfAda?.displayName).toBe(ADA.name);
		expect(inviteOfLinus?.displayName).toBeNull();
		expect(invitations.every(({ sendInvitationMessage }) => !sendInvitationMessage)).toBe(true);
		expect(invitations.every(({ redirectUrl }) => redirectUrl.includes(FABRIKAM.id))).toBe(true);

		// The tenant holds the app for everyone's permissions, assigned to the four accounts and no
		// other, requiring assignment, and nothing of the onboarding app.
		const app = await findBridgeApp(FABRIKAM.id);
		const adaId = inviteOfAda?.invitedUserId ?? '';
		const linusId = inviteOfLinus?.invitedUserId ?? '';
		expect([...(app?.assignedAccountIds ?? [])].sort()).toEqual(
			[adaId, linusId, accountIds.get(GRACE.address), accountIds.get(ALAN.address)].sort()
		);
		expect(app?.assignmentRequired).toBe(true);
		expect(app?.grants).toHaveLength(1);
		const held = (await microsoft.control.listApplications(FABRIKAM.id)).map(({ appId }) => appId);
		expect(held).not.toContain(microsoft.onboardingApp?.clientId);
		expect(await signInToBridge(FABRIKAM.id, ALAN.address)).toBe('signed in');
		expect(await signInToBridge(FABRIKAM.id, FABRIKAM.bystander)).toBe('not assigned');

		// The platform kept which accounts the people have, and which of them it made.
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[FABRIKAM.id] ?? [];
		expect(kept).toEqual(
			[
				{ person: ADA, accountId: adaId, createdBySetup: true },
				{ person: ALAN, accountId: accountIds.get(ALAN.address), createdBySetup: false },
				{ person: GRACE, accountId: accountIds.get(GRACE.address), createdBySetup: false },
				{ person: LINUS, accountId: linusId, createdBySetup: true }
			].map(({ person, accountId, createdBySetup }) => ({
				matrixUserId: makeMatrixUserId(person),
				address: person.address,
				accountId,
				createdBySetup,
				isAssigned: true
			}))
		);

		// The trace says it done, and the tenant's setup is done.
		const record = await readSetupRecord(FABRIKAM.id);
		expect(record).toMatchObject({ outcome: 'done', step: null, reason: null });
		expect(await readSetupWord(FABRIKAM.id)).toBe('done');

		// In each language.
		for (const language of LANGUAGES) {
			const localized = await owner.visit(pageUrl, { 'accept-language': language });
			const text = CATALOGUES[language].connection.setup.progress;
			expect(localized.html, language).toContain(makeStepLine(language, 'invitation', 'done'));
			expect(localized.html, language).toContain(makePageText(language, text.invited(2)));
			expect(localized.html, language).toContain(makePageText(language, text.assigned(4, 4)));
		}
	});

	it('invites nobody again in a tenant whose guest accounts an earlier session made, uses them as they are, and changes nothing that is done', async () => {
		const invitationsBefore = await microsoft.control.listInvitations(FABRIKAM.id);
		const appBefore = await findBridgeApp(FABRIKAM.id);
		const again: Bridge = { id: secondBridgeId, serverName: SECOND_SERVER_NAME };

		const { page } = await runSession(FABRIKAM, again);

		for (const step of [
			'application',
			'grant',
			'invitation',
			'assignment',
			'requirement',
			'cleanup'
		] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(0)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(4, 4)));
		expect(await microsoft.control.listInvitations(FABRIKAM.id)).toEqual(invitationsBefore);
		expect(await findBridgeApp(FABRIKAM.id)).toEqual(appBefore);
		// The second bridge made none of these accounts: it records them as not made by its session.
		const kept =
			(await readTenantAccounts(platform.databaseUrl, secondBridgeId))[FABRIKAM.id] ?? [];
		expect(kept).toHaveLength(4);
		expect(kept.every(({ createdBySetup, isAssigned }) => !createdBySetup && isAssigned)).toBe(
			true
		);
		expect(await readSetupWord(FABRIKAM.id, secondBridgeId)).toBe('done');
	});

	it('leaves a partner tenant incomplete at the invitation when it left people for their address, which it names, and goes on with the others', async () => {
		const { page } = await runSession(TAILWIND);

		for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		for (const step of ['invitation', 'assignment'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'left'));
		}
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(1)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(1, 4)));
		// An address that Microsoft does not accept for a guest account is left by itself, and stops nobody.
		expect(page.html).toContain(makePersonLine('fr', TRIXIE.address, 'invalid address'));
		expect(page.html).toContain(makePersonLine('fr', HEDY.address, 'own domain'));
		expect(page.html).toContain(makePersonLine('fr', DENNIS.address, 'several accounts'));
		expect(page.html).not.toContain(IRIS.address);
		expect(page.html).toContain(makePageText('fr', fr.setup.incomplete.invitation));
		// The people left are for the tenant admin to assign, and the invitations are not theirs to do.
		expect(page.html).toContain(makePageText('fr', fr.assignStep));
		for (const text of [fr.inviteStep, fr.requireAssignmentStep, fr.leftIntro]) {
			expect(page.html).not.toContain(makePageText('fr', text));
		}
		expect(page.html).toContain(makePageText('fr', fr.script(microsoft.clientId)));

		// Only the person whom no account carried, and who is not at the tenant's own domain, was invited.
		const invitations = await microsoft.control.listInvitations(TAILWIND.id);
		expect(invitations.map(({ address }) => address)).toEqual([IRIS.address]);
		expect(invitations[0]?.displayName).toBe(IRIS.name);
		const app = await findBridgeApp(TAILWIND.id);
		expect(app?.assignedAccountIds).toEqual([invitations[0]?.invitedUserId]);
		expect(app?.assignmentRequired).toBe(true);
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[TAILWIND.id] ?? [];
		expect(kept.map(({ matrixUserId }) => matrixUserId)).toEqual([makeMatrixUserId(IRIS)]);

		expect(await readSetupRecord(TAILWIND.id)).toMatchObject({
			outcome: 'failed',
			step: 'invitation',
			reason: 'people left'
		});
		expect(await readSetupWord(TAILWIND.id)).toBe('incomplete');
	});

	it('names the guest invite settings of a tenant that refuses the invitations, assigns the account that it found, and leaves the invitations to the tenant admin', async () => {
		const { page, owner, pageUrl } = await runSession(WINGTIP);

		for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		// The accounts to invite are the ones to assign too, which the count of the accounts assigned says.
		for (const step of ['invitation', 'assignment'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'left'));
		}
		// The refusal names the cause, and stands alone for the invitations left.
		expect(page.html).toContain(
			makePageText('fr', fr.setup.progress.refusals['guest invite settings'])
		);
		expect(page.html).not.toContain(makePageText('fr', fr.setup.incomplete.invitation));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(0)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(1, 3)));
		// The invitations and what follows them are the tenant admin's, with the script.
		for (const text of [fr.inviteStep, fr.assignGuestsStep, fr.script(microsoft.clientId)]) {
			expect(page.html).toContain(makePageText('fr', text));
		}
		expect(page.html).not.toContain(makePageText('fr', fr.requireAssignmentStep));
		expect(page.html).not.toContain(JOAN.address);

		expect(await microsoft.control.listInvitations(WINGTIP.id)).toEqual([]);
		const app = await findBridgeApp(WINGTIP.id);
		expect(app?.assignedAccountIds).toEqual([accountIds.get(LEE.address)]);
		expect(app?.assignmentRequired).toBe(true);
		expect(await readSetupRecord(WINGTIP.id)).toMatchObject({
			outcome: 'failed',
			step: 'invitation',
			reason: 'guest invite settings'
		});
		expect(await readSetupWord(WINGTIP.id)).toBe('incomplete');
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[WINGTIP.id] ?? [];
		expect(kept.map(({ matrixUserId, createdBySetup }) => [matrixUserId, createdBySetup])).toEqual([
			[makeMatrixUserId(LEE), false]
		]);

		// In each language, with the roles and the setting named as Microsoft names them there.
		for (const language of LANGUAGES) {
			const localized = await owner.visit(pageUrl, { 'accept-language': language });
			const { refusals } = CATALOGUES[language].connection.setup.progress;
			expect(localized.html, language).toContain(
				makePageText(language, refusals['guest invite settings'])
			);
			expect(localized.html, language).not.toContain(
				makePageText(language, refusals['cross-tenant access settings'])
			);
		}
	});

	it('names the cross-tenant access settings of a tenant that refuses an invitation with them, in each language', async () => {
		const { page, owner, pageUrl } = await runSession(LITWARE);

		expect(page.html).toContain(makeStepLine('fr', 'invitation', 'left'));
		expect(page.html).toContain(
			makePageText('fr', fr.setup.progress.refusals['cross-tenant access settings'])
		);
		expect(page.html).toContain(makePageText('fr', fr.inviteStep));
		expect(await readSetupRecord(LITWARE.id)).toMatchObject({
			outcome: 'failed',
			step: 'invitation',
			reason: 'cross-tenant access settings'
		});
		for (const language of LANGUAGES) {
			const localized = await owner.visit(pageUrl, { 'accept-language': language });
			const { refusals } = CATALOGUES[language].connection.setup.progress;
			expect(localized.html, language).toContain(
				makePageText(language, refusals['cross-tenant access settings'])
			);
		}
	});

	it('invites a person under no name where the directory does not answer, rather than leave the tenant without its guest account', async () => {
		directory.setAvailable(false);
		try {
			const { page } = await runSession(ADATUM);

			for (const step of ['invitation', 'assignment', 'requirement', 'cleanup'] as const) {
				expect(page.html).toContain(makeStepLine('fr', step, 'done'));
			}
			expect(page.html).toContain(makePageText('fr', fr.setup.done));
		} finally {
			directory.setAvailable(true);
		}

		const [invitation] = await microsoft.control.listInvitations(ADATUM.id);
		expect(invitation?.address).toBe(NED.address);
		expect(invitation?.displayName).toBeNull();
		expect((await findBridgeApp(ADATUM.id))?.assignedAccountIds).toEqual([
			invitation?.invitedUserId
		]);
	});

	it('does not require assignment, nor say that an invitation was refused, where Microsoft refused a lookup of the accounts, whose person may have a link', async () => {
		await microsoft.control.scriptSetupFault('findAccount', 403);

		const { page } = await runSession(ALPINE);

		// No account was looked for, so that nobody who has one is left out of the app by its requirement.
		for (const step of ['application', 'grant', 'cleanup'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		for (const step of ['invitation', 'assignment', 'requirement'] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'left'));
		}
		const app = await findBridgeApp(ALPINE.id);
		expect(app?.assignmentRequired).toBe(false);
		expect(await microsoft.control.listInvitations(ALPINE.id)).toEqual([]);
		// The page says of no invitation that it was refused, since none was made, and tells the tenant admin
		// that every account still signs in, with what to do.
		for (const refusal of Object.values(fr.setup.progress.refusals)) {
			expect(page.html).not.toContain(makePageText('fr', refusal));
		}
		expect(page.html).toContain(makePageText('fr', fr.setup.incomplete.invitation));
		for (const text of [
			fr.requireAssignmentStep,
			fr.inviteStep,
			fr.assignGuestsStep,
			fr.leftIntro
		]) {
			expect(page.html).toContain(makePageText('fr', text));
		}
		expect(await readSetupRecord(ALPINE.id)).toMatchObject({
			outcome: 'failed',
			step: 'invitation',
			reason: 'refused'
		});
		expect(await readSetupWord(ALPINE.id)).toBe('incomplete');
	});

	it('records as made by the session no account that an invitation answers with as completed, counts no invitation for it, and assigns it', async () => {
		const { page } = await runSession(BRIGHT);

		for (const step of [
			'application',
			'grant',
			'invitation',
			'assignment',
			'requirement',
			'cleanup'
		] as const) {
			expect(page.html).toContain(makeStepLine('fr', step, 'done'));
		}
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(0)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.assigned(1, 1)));
		const beaId = accountIds.get(BEA.address);
		const invitations = await microsoft.control.listInvitations(BRIGHT.id);
		expect(invitations).toHaveLength(1);
		expect(invitations[0]).toMatchObject({
			address: BEA.address,
			status: 'Completed',
			invitedUserId: beaId
		});
		expect((await findBridgeApp(BRIGHT.id))?.assignedAccountIds).toEqual([beaId]);
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[BRIGHT.id] ?? [];
		expect(kept).toEqual([
			{
				matrixUserId: makeMatrixUserId(BEA),
				address: BEA.address,
				accountId: beaId,
				createdBySetup: false,
				isAssigned: true
			}
		]);
		expect(await readSetupWord(BRIGHT.id)).toBe('done');
	});

	it('stops at its next call when the organization removes its bridge, keeps no account nor person, says so on its page, and still deletes the onboarding app', async () => {
		const removed: Bridge = { id: thirdBridgeId, serverName: THIRD_SERVER_NAME };
		await microsoft.control.holdSetupCall('invite');
		const session = await startSession(ZENITH, removed);
		await waitForValue(async () => {
			const page = await session.owner.visit(session.pageUrl);
			return page.html.includes(makeStepLine('fr', 'invitation', 'running')) ? page : null;
		}, 'the page to show the invitations running');

		const deleted = await platform.callApi('DELETE', `/bridges/${removed.id}`);
		await microsoft.control.releaseSetupCalls();
		const { page } = await session.finish();

		expect(deleted.status).toBe(200);
		// The invitation that was in flight went through, and no other was made after it.
		const invitations = await microsoft.control.listInvitations(ZENITH.id);
		expect(invitations.map(({ address }) => address)).toEqual([RUTH.address]);
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.bridgeRemoved));
		// The count holds the invitation that went through, though the stop came between two saves.
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.invited(1)));
		expect(page.html).toContain(makeStepLine('fr', 'invitation', 'left'));
		expect(page.html).toContain(makeStepLine('fr', 'cleanup', 'done'));
		for (const text of [
			fr.inviteStep,
			fr.assignGuestsStep,
			fr.requireAssignmentStep,
			fr.setup.incomplete.invitation
		]) {
			expect(page.html).not.toContain(makePageText('fr', text));
		}
		expect(page.html).not.toContain(ZOE.address);
		// The onboarding app is out of the tenant whatever happened, and nothing of the people is kept.
		const held = (await microsoft.control.listApplications(ZENITH.id)).map(({ appId }) => appId);
		expect(held).not.toContain(microsoft.onboardingApp?.clientId);
		expect(await readTenantAccounts(platform.databaseUrl, removed.id)).toEqual({});
		const left = await readSetupPeople(platform.databaseUrl, removed.id);
		expect(Object.keys(left)).toEqual([ZENITH.id]);
		expect(left[ZENITH.id]).toEqual([]);
		expect(await readSetupRecord(ZENITH.id, THIRD_ORGANIZATION)).toMatchObject({
			outcome: 'failed',
			step: 'invitation',
			reason: 'bridge removed'
		});
	});

	it('erases the accounts and the people that the setups kept when the bridge is deleted, and keeps how each tenant was left', async () => {
		const before = await readTenantAccounts(platform.databaseUrl, bridgeId);
		const left = await readSetupPeople(platform.databaseUrl, bridgeId);
		expect(Object.keys(before).length).toBeGreaterThan(0);
		expect(JSON.stringify(left[TAILWIND.id])).toContain(makeMatrixUserId(HEDY));

		const deleted = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(deleted.status).toBe(200);
		expect(await readTenantAccounts(platform.databaseUrl, bridgeId)).toEqual({});
		const after = await readSetupPeople(platform.databaseUrl, bridgeId);
		expect(Object.keys(after).sort()).toEqual(Object.keys(left).sort());
		expect(Object.values(after).every((people) => JSON.stringify(people) === '[]')).toBe(true);
	});
});
