import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, makeBoxesSubmissionUrl, readBoxesForm, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { followSetupPage } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import {
	beginTenantSession,
	walkTenantSession,
	type SessionAsk,
	type SessionStart
} from './harness/platform-sessions.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { readSetupDeletedPeople, readTenantAccounts } from './harness/postgres.js';
import { makeStepLine } from './harness/setup-page.js';
import { waitForValue, waitUntil } from './harness/wait.js';

// The guest accounts that a setup made for people who left, which the box of an update URL's page has the
// session delete: only those the page listed when the box was ticked, only those still eligible just before
// each deletion, and never one that another organization's bridge names or whose assignment stays.

const ORGANIZATION = 'org-delete-guests';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
const OTHER_ORGANIZATION = 'org-delete-guests-b';
const OTHER_SERVER_NAME = `${OTHER_ORGANIZATION}.example.com`;

const QUARTZ = {
	id: randomUUID(),
	name: 'Quartz Partners',
	domain: 'quartz-partners.test',
	// An administrator who may change the apps of the tenant and delete its accounts, and one who may only
	// change its apps.
	admin: 'admin@quartz-partners.test',
	appAdmin: 'apps@quartz-partners.test'
};

interface Person {
	readonly uid: string;
	readonly address: string;
}

function makePerson(uid: string): Person {
	return { uid, address: `${uid}@elsewhere.test` };
}

const ADA = makePerson('ada');
const CAL = makePerson('cal');
const DEE = makePerson('dee');
const EVA = makePerson('eva');
const FAY = makePerson('fay');
const GIA = makePerson('gia');
const ALL = [ADA, CAL, DEE, EVA, FAY];

const fr = CATALOGUES.fr.connection;
const TICKED: SessionStart = { ticked: ['deleteGuests'] };
const DELETE_SCOPE = 'User.DeleteRestore.All';
// The platform stops and starts again, and its bridges with it.
const RESTART_TIMEOUT_MS = 300_000;

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly {
		readonly kind: string;
		readonly id: string;
		readonly change: string | null;
	}[];
}

describe('the deletion of the guest accounts of the people who left', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let otherBridgeId = '';

	const putAllowlist = async (
		people: readonly Person[],
		forBridge: string = bridgeId,
		serverName: string = SERVER_NAME
	): Promise<void> => {
		for (const person of people) homeserver.knowAccount(`@${person.uid}:${serverName}`);
		const put = await platform.callApi(
			'PUT',
			`/bridges/${forBridge}/allowlist`,
			people.map((person) => ({
				matrixUserId: `@${person.uid}:${serverName}`,
				email: person.address,
				tenants: [QUARTZ.name]
			}))
		);
		if (put.status !== 200) throw new Error(`The allowlist answered ${String(put.status)}`);
	};
	const session = (
		ask: SessionAsk = { tenantId: QUARTZ.id },
		start: SessionStart = {},
		forBridge: string = bridgeId,
		admin: string = QUARTZ.admin
	): Promise<{ readonly before: Page; readonly page: Page }> =>
		walkTenantSession(platform, microsoft, forBridge, admin, ask, start);
	const readTenant = async (): Promise<
		| {
				readonly setup: string;
				readonly changes?: readonly unknown[];
				readonly stepsLeft?: readonly {
					readonly step: string;
					readonly roles: readonly string[];
				}[];
		  }
		| undefined
	> =>
		(
			(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
				tenants: { partners: { id: string; setup: string }[] };
			}
		).tenants.partners.find(({ id }) => id === QUARTZ.id);
	const readAssigned = async (): Promise<ReadonlySet<string>> =>
		new Set(
			(await microsoft.control.listApplications(QUARTZ.id)).find(
				({ appId }) => appId === microsoft.clientId
			)?.assignedAccountIds ?? []
		);
	// The object id of the guest account that a session invited at the address, the last one.
	const findGuest = async (address: string): Promise<string> => {
		const last = (await microsoft.control.listInvitations(QUARTZ.id))
			.filter((invitation) => invitation.address === address)
			.at(-1);
		if (last === undefined) throw new Error(`No guest account was invited at ${address}`);
		return last.invitedUserId;
	};
	const isDeleted = async (accountId: string): Promise<boolean> => {
		const held = (await microsoft.control.listAccounts(QUARTZ.id)).find(
			({ id }) => id === accountId
		);
		if (held === undefined) throw new Error(`The tenant never held ${accountId}`);
		return held.isDeleted;
	};
	const readRows = async () =>
		(await readTenantAccounts(platform.databaseUrl, bridgeId))[QUARTZ.id] ?? [];
	const readRecords = async (): Promise<readonly TracedRecord[]> =>
		(
			(await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`)).body as {
				records: TracedRecord[];
			}
		).records;
	// The record of the last session of the tenant: the trace lists the newest first.
	const readLastSetupRecord = async (): Promise<TracedRecord> => {
		const record = (await readRecords()).find(({ action }) => action === 'tenant.setup');
		if (record === undefined) throw new Error('The trace holds no tenant.setup record');
		return record;
	};
	const askUpdateUrl = async (): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {
			tenantId: QUARTZ.id
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	// The session has started and stands at the listing of its assignments, where a long session spends its
	// time: nothing it deletes is decided before it moves on.
	const waitUntilAtAssignments = async (owner: Browser, answered: Page): Promise<void> => {
		const pageUrl = answered.location;
		if (pageUrl === null) throw new Error('No page follows the session');
		await waitForValue(async () => {
			const held = await owner.visit(pageUrl);
			return held.html.includes(makeStepLine('fr', 'assignment', 'running')) ? held : null;
		}, 'the session to stand at its assignments');
	};
	// Puts everybody back on the allowlist, and has a session make whatever that needs: an account that
	// stayed is assigned again, and one that was deleted is invited as a new person.
	const restoreEverybody = async (): Promise<void> => {
		await putAllowlist(ALL);
		await session();
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	};
	const expectSentBack = (answer: Page, url: string): void => {
		// A refusal of the tick: the page again, with its sentence, and no sign-in, so that no cookie of a leg.
		expect(answer.status).toBe(303);
		expect(answer.location?.pathname).toBe(new URL(url).pathname);
		expect(answer.location?.search).toBe('?listChanged');
		expect(answer.headers.getSetCookie()).toEqual([]);
	};

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([
				[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }],
				[OTHER_ORGANIZATION, { chartVersion: CHART_VERSION, domain: OTHER_SERVER_NAME }]
			])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		for (const person of [...ALL, GIA]) platform.logGuard.addCanary(person.address);
		platform.logGuard.addCanary(QUARTZ.admin);
		platform.logGuard.addCanary(QUARTZ.appAdmin);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		await microsoft.control.addTenant(QUARTZ.id, QUARTZ.name, [QUARTZ.domain]);
		await microsoft.control.addUser(QUARTZ.id, QUARTZ.admin, 'Member', [], null, true, [
			'Cloud Application Administrator',
			'User Administrator'
		]);
		await microsoft.control.addUser(QUARTZ.id, QUARTZ.appAdmin, 'Member', [], null, true, [
			'Cloud Application Administrator'
		]);
		for (const [organization, serverName] of [
			[ORGANIZATION, SERVER_NAME],
			[OTHER_ORGANIZATION, OTHER_SERVER_NAME]
		] as const) {
			const created = await platform.callApi('POST', '/bridges', {
				organizationId: organization,
				serverName,
				homeserverUrl: homeserver.url,
				twakeChatUrl: `https://chat.${serverName}`,
				tenants: {
					home: {
						id: randomUUID(),
						name: `Home of ${organization}`,
						emailDomains: ['contoso.test']
					},
					partners: []
				}
			});
			if (created.status !== 201)
				throw new Error(`The creation answered ${String(created.status)}`);
			const { id } = created.body as { id: string };
			if (organization === ORGANIZATION) bridgeId = id;
			else otherBridgeId = id;
			await signAgreement(platform, id);
		}
		// The tenant is connected by a session, which finds nobody, and its five people are named, so that the
		// session that follows invites and assigns them.
		await session({ role: 'partner' });
		await putAllowlist(ALL);
		await session();
	}, 600_000);

	afterEach(() => {
		expect(platform.findLogViolations()).toEqual([]);
	});

	afterAll(async () => {
		const failures = (await platform?.stop()) ?? [];
		await microsoft?.close();
		await workplace?.close();
		await homeserver?.close();
		expect(failures).toEqual([]);
	});

	it('shows no box of the guest accounts while nobody left, and answers the link of the page with the redirect to Microsoft', async () => {
		const url = await askUpdateUrl();
		const owner = new Browser();

		const shown = await owner.visit(url);
		const started = await owner.visit(`${url}/setup`);

		expect(shown.html).not.toContain('name="deleteGuests"');
		expect(shown.html).not.toContain(makePageText('fr', fr.update.deleteTitle));
		// The tenant gave no optional permission, so that their boxes are the page's one form.
		expect(shown.html).toContain('<input type="checkbox" name="files" value="1">');
		expect(shown.headers.get('content-security-policy')).toContain("form-action 'self'");
		expect(started.status).toBe(302);
		expect(started.location?.searchParams.get('scope')).not.toContain(DELETE_SCOPE);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	});

	it('lists the guest accounts of the people who left in a box that sends a digest of the list, deletes nothing while the box is unticked, and offers them again', async () => {
		await putAllowlist([CAL, DEE, EVA, FAY]);
		const guest = await findGuest(ADA.address);

		const { before, started, owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			QUARTZ.admin,
			{ tenantId: QUARTZ.id },
			{ ticked: [] }
		);
		const after = await followSetupPage(answered, owner);

		// The page lists the account by address, says what the deletion does and takes, and holds the digest of
		// the list, never an id of Microsoft's.
		for (const text of [
			fr.update.deleteTitle,
			fr.update.deleteIntro,
			fr.update.deleteLabel,
			fr.update.deleteNote,
			fr.update.deleteUnticked
		]) {
			expect(before.html).toContain(makePageText('fr', text));
		}
		expect(before.html).toContain(`<code>${ADA.address}</code>`);
		expect(before.html).not.toContain(guest);
		expect(before.html).not.toContain(makePageText('fr', fr.update.deleteOthers));
		expect(before.html).not.toContain(makePageText('fr', fr.update.deleteChanged));
		expect(before.headers.get('content-security-policy')).toContain("form-action 'self'");
		// A form is answered by a page that redirects, with the cookie of the leg, and the same address as a link:
		// a browser stops a form that a redirect to another origin answers.
		expect(started.status).toBe(200);
		expect(started.html).toContain('http-equiv="refresh" content="0;url=');
		expect(started.html).toContain('class="continue"');
		expect(started.headers.get('content-security-policy')).toContain("form-action 'none'");
		expect(started.headers.get('cache-control')).toBe('no-store');
		expect(started.headers.getSetCookie()).toHaveLength(1);
		// Unticked, the session does not ask for the permission, deletes nothing, and says nothing of it.
		expect(started.location?.searchParams.get('scope')).not.toContain(DELETE_SCOPE);
		expect(after.html).not.toContain(makePageText('fr', fr.setup.progress.steps.deletion));
		expect(after.html).not.toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(await isDeleted(guest)).toBe(false);
		expect(await readRows()).toContainEqual(
			expect.objectContaining({ address: ADA.address, createdBySetup: true, isAssigned: false })
		);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	});

	it('deletes the guest accounts that the page listed when the box was ticked, takes their records away, and traces each by its person, with no address and no id of Microsoft’s', async () => {
		const guest = await findGuest(ADA.address);

		const { before, started, owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			QUARTZ.admin,
			{ tenantId: QUARTZ.id },
			TICKED
		);
		const after = await followSetupPage(answered, owner);

		expect(before.html).toContain(`<code>${ADA.address}</code>`);
		expect(started.location?.searchParams.get('scope')).toContain(DELETE_SCOPE);
		expect(await isDeleted(guest)).toBe(true);
		expect((await readRows()).some(({ address }) => address === ADA.address)).toBe(false);
		expect(after.html).toContain(makeStepLine('fr', 'deletion', 'done'));
		expect(after.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(after.html).not.toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		const record = await readLastSetupRecord();
		expect(record).toMatchObject({ outcome: 'done' });
		expect(record.targets.filter(({ kind }) => kind === 'matrix-user')).toEqual([
			{ kind: 'matrix-user', id: `@ada:${SERVER_NAME}`, change: 'removed' }
		]);
		const trace = JSON.stringify(await readRecords());
		expect(trace).not.toContain(ADA.address);
		expect(trace).not.toContain(guest);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readTenant()).not.toHaveProperty('changes');

		// A person put back after the deletion is invited as a new person, whose account is the one assigned.
		await putAllowlist(ALL);
		expect((await readTenant())?.changes).toEqual([
			{ kind: 'person added', matrixUserId: `@ada:${SERVER_NAME}` }
		]);
		const invitations = (await microsoft.control.listInvitations(QUARTZ.id)).length;
		await session();
		expect((await microsoft.control.listInvitations(QUARTZ.id)).length).toBe(invitations + 1);
		const renewed = await findGuest(ADA.address);
		expect(renewed).not.toBe(guest);
		expect(await readAssigned()).toContain(renewed);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
	});

	it('sends the browser back to the page, with a sentence above the list and no sign-in, where the list is not the one the tick named', async () => {
		await putAllowlist([ADA, DEE, EVA, FAY]);
		const url = await askUpdateUrl();
		const owner = new Browser();
		const shown = await owner.visit(url);
		expect(shown.html).toContain(`<code>${CAL.address}</code>`);
		const form = readBoxesForm(shown.html, new URL(url));
		// Dee leaves while the page is open: the list that the platform finds is no more the one that was shown.
		await putAllowlist([ADA, EVA, FAY]);

		const sent = await owner.submit(makeBoxesSubmissionUrl(form, ['deleteGuests']));

		expectSentBack(sent, url);
		if (sent.location === null) throw new Error('No page to go back to');
		const again = await owner.visit(sent.location);
		const sentence = makePageText('fr', fr.update.deleteChanged);
		expect(again.html).toContain(sentence);
		expect(again.html.indexOf(sentence)).toBeLessThan(
			again.html.indexOf(makePageText('fr', fr.update.deleteIntro))
		);
		expect(again.html).toContain(`<code>${CAL.address}</code>`);
		expect(again.html).toContain(`<code>${DEE.address}</code>`);
		// What a browser sends is no list: a digest that is none, and the ids themselves, send it back too.
		const cal = await findGuest(CAL.address);
		for (const forged of ['0'.repeat(64), cal, `${cal},${await findGuest(DEE.address)}`]) {
			expectSentBack(await owner.submit(`${url}/setup?form=setup&deleteGuests=${forged}`), url);
		}
		expect(await isDeleted(cal)).toBe(false);

		// The page that follows the sentence has the right list: ticking it deletes both accounts.
		const { page } = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(await isDeleted(cal)).toBe(true);
		expect(await isDeleted(await findGuest(DEE.address))).toBe(true);
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.deleted(2)));
		await restoreEverybody();
	});

	it('follows a tick only where it comes from the page’s own form, never from an address that someone sent, or from a link of another site', async () => {
		await putAllowlist([ADA, CAL, DEE, EVA]);
		const url = await askUpdateUrl();
		const owner = new Browser();
		const shown = await owner.visit(url);
		const ticked = makeBoxesSubmissionUrl(readBoxesForm(shown.html, new URL(url)), [
			'deleteGuests'
		]);

		// The organization’s admin holds the URL, reads the digest on the page and sends the address with the
		// box ticked already: opened from a message, or from a link of another site, it asks nothing of Microsoft.
		for (const site of ['none', 'cross-site', 'same-site']) {
			const refused = await owner.visit(ticked, { 'sec-fetch-site': site });
			expect(refused.status, site).toBe(303);
			expect(refused.location?.pathname, site).toBe(new URL(url).pathname);
			expect(refused.location?.search, site).toBe('');
			expect(refused.headers.getSetCookie(), site).toEqual([]);
		}
		// The form of the page, which the person saw with its words, starts the session, with the permission.
		const started = await owner.submit(ticked);
		expect(started.status).toBe(200);
		expect(started.html).toContain('http-equiv="refresh"');
		expect(started.location?.searchParams.get('scope')).toContain(DELETE_SCOPE);
		// A browser that sends no such header is not covered, which the decision says.
		const unsaid = await fetch(ticked, { redirect: 'manual' });
		expect(unsaid.status).toBe(200);
		// A link without a tick opens from anywhere.
		expect((await owner.visit(`${url}/setup`, { 'sec-fetch-site': 'cross-site' })).status).toBe(
			302
		);
		await restoreEverybody();
	});

	it('tells a tick that names a list that is empty now that no guest account is left to delete, above the button, and shows no box of the guest accounts', async () => {
		await putAllowlist([ADA, CAL, DEE, EVA]);
		const url = await askUpdateUrl();
		const owner = new Browser();
		const form = readBoxesForm((await owner.visit(url)).html, new URL(url));
		// Fay is named again while the page is open: nobody left, and her account was never touched.
		await putAllowlist(ALL);

		const sent = await owner.submit(makeBoxesSubmissionUrl(form, ['deleteGuests']));

		expectSentBack(sent, url);
		if (sent.location === null) throw new Error('No page to go back to');
		const again = await owner.visit(sent.location);
		expect(again.html).toContain(makePageText('fr', fr.update.deleteGone));
		expect(again.html).not.toContain(makePageText('fr', fr.update.deleteChanged));
		expect(again.html).not.toContain('name="deleteGuests"');
		// The boxes of the optional permissions are still on the page, and none is ticked now: the sentence
		// says so, in the same alert.
		expect(again.html).toContain('name="files"');
		expect(again.html).toContain(makePageText('fr', fr.update.ticksCleared));
		// Nothing waits, and the title has its sentence under it.
		expect(again.html).toContain(makePageText('fr', fr.update.noChanges));
	});

	it('keeps the account of a person who is put back after the box was ticked, which the allowlist read again before the deletion shows', async () => {
		await putAllowlist([ADA, CAL, DEE, FAY]);
		const eva = await findGuest(EVA.address);
		await microsoft.control.holdSetupCall('listAssignments');
		const { owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			QUARTZ.admin,
			{ tenantId: QUARTZ.id },
			TICKED
		);
		await waitUntilAtAssignments(owner, answered);

		await putAllowlist(ALL);
		await microsoft.control.releaseSetupCalls();
		const page = await followSetupPage(answered, owner);

		expect(await isDeleted(eva)).toBe(false);
		expect(await readAssigned()).toContain(eva);
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		expect(await readTenant()).not.toHaveProperty('changes');
	});

	it('deletes only the accounts that the page listed, so that a person who left after the tick only loses the assignment at the next session, which offers the deletion', async () => {
		await putAllowlist([ADA, CAL, DEE, EVA]);
		const fay = await findGuest(FAY.address);
		const dee = await findGuest(DEE.address);
		await microsoft.control.holdSetupCall('listAssignments');
		const { owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			QUARTZ.admin,
			{ tenantId: QUARTZ.id },
			TICKED
		);
		await waitUntilAtAssignments(owner, answered);

		// Dee leaves once the box was ticked.
		await putAllowlist([ADA, CAL, EVA]);
		await microsoft.control.releaseSetupCalls();
		const first = await followSetupPage(answered, owner);

		expect(await isDeleted(fay)).toBe(true);
		expect(await isDeleted(dee)).toBe(false);
		expect(first.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(first.html).not.toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		// The next page offers hers, and the session after ticking it removes her assignment, then deletes her.
		const second = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(second.before.html).toContain(`<code>${DEE.address}</code>`);
		expect(second.before.html).not.toContain(`<code>${FAY.address}</code>`);
		expect(await isDeleted(dee)).toBe(true);
		expect(second.page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		await restoreEverybody();
	});

	it('never deletes an account that another organization’s allowlist names in the tenant, says so only on the page that follows the session, and deletes it once nobody names it', async () => {
		// The other organization connects the same tenant and names Ada’s address under an account of its own.
		await session({ role: 'partner' }, {}, otherBridgeId);
		await putAllowlist([ADA], otherBridgeId, OTHER_SERVER_NAME);
		await session({ tenantId: QUARTZ.id }, {}, otherBridgeId);
		const account = await findGuest(ADA.address);
		await putAllowlist([CAL, DEE, EVA, FAY]);

		const first = await session({ tenantId: QUARTZ.id }, TICKED);

		// The page before the sign-in lists Ada as any other, and the answers say nothing of the other organization.
		expect(first.before.html).toContain(`<code>${ADA.address}</code>`);
		expect(first.before.html).not.toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(await isDeleted(account)).toBe(false);
		expect(await readAssigned()).toContain(account);
		expect(first.page.html).toContain(makePageText('fr', fr.setup.progress.kept(1)));
		expect(first.page.html).toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		expect(first.page.html).not.toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		const trace = JSON.stringify(await readRecords());
		expect(trace).not.toContain(OTHER_ORGANIZATION);
		expect((await readLastSetupRecord()).targets.some(({ kind }) => kind === 'matrix-user')).toBe(
			false
		);
		expect(
			JSON.stringify((await platform.callApi('GET', `/bridges/${bridgeId}`)).body)
		).not.toContain(OTHER_ORGANIZATION);

		// The other organization no longer names the address: the next session removes the assignment and deletes.
		await putAllowlist([], otherBridgeId, OTHER_SERVER_NAME);
		const second = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(await isDeleted(account)).toBe(true);
		expect(second.page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		await restoreEverybody();
	});

	it('never offers a guest account that the tenant had before the setup, and says that the session deletes none of the other accounts listed above', async () => {
		// The tenant held Gia’s guest account before the setup: the session finds it and assigns it.
		const gia = await microsoft.control.addUser(QUARTZ.id, GIA.address, 'Guest');
		await putAllowlist([...ALL, GIA]);
		await session();
		expect(await readAssigned()).toContain(gia);
		const fay = await findGuest(FAY.address);
		await putAllowlist([ADA, CAL, DEE, EVA]);

		const { before, page } = await session({ tenantId: QUARTZ.id }, TICKED);

		// Both accounts are listed as losing their assignment, and only Fay’s is under the box.
		const box = before.html.slice(before.html.indexOf(makePageText('fr', fr.update.deleteIntro)));
		expect(before.html).toContain(`<code>${GIA.address}</code>`);
		expect(box).toContain(`<code>${FAY.address}</code>`);
		expect(box).not.toContain(`<code>${GIA.address}</code>`);
		expect(before.html).toContain(makePageText('fr', fr.update.deleteOthers));
		expect(await isDeleted(fay)).toBe(true);
		expect(await isDeleted(gia)).toBe(false);
		expect(await readAssigned()).not.toContain(gia);
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.unassigned(2)));
		await restoreEverybody();
	});

	it('deletes no account whose assignment was not removed, counts it as kept, and offers it again at the next session', async () => {
		await putAllowlist([ADA, CAL, DEE, EVA]);
		const fay = await findGuest(FAY.address);
		await microsoft.control.scriptSetupFault('unassign', 403);

		const first = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(await isDeleted(fay)).toBe(false);
		expect(await readAssigned()).toContain(fay);
		expect(first.page.html).toContain(makeStepLine('fr', 'assignment', 'left'));
		expect(first.page.html).toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		expect(first.page.html).not.toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(await readLastSetupRecord()).toMatchObject({
			outcome: 'failed',
			step: 'assignment',
			reason: 'refused'
		});

		const second = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(second.before.html).toContain(`<code>${FAY.address}</code>`);
		expect(await isDeleted(fay)).toBe(true);
		expect(second.page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		await restoreEverybody();
	});

	it('leaves the deletion as a step with its two roles where the account that signed in holds neither, which deletes nothing, and the update URL finishes it', async () => {
		await putAllowlist([ADA, EVA, FAY, DEE]);
		const cal = await findGuest(CAL.address);

		const refused = await session({ tenantId: QUARTZ.id }, TICKED, bridgeId, QUARTZ.appAdmin);

		expect(await isDeleted(cal)).toBe(false);
		expect(refused.page.html).toContain(makeStepLine('fr', 'deletion', 'left'));
		expect(refused.page.html).toContain(makePageText('fr', fr.setup.incomplete.deletion));
		for (const role of ['User Administrator', 'Privileged Authentication Administrator'] as const) {
			expect(refused.page.html).toContain(makePageText('fr', fr.setup.progress.roleNames[role]));
		}
		expect(refused.page.html).not.toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(await readLastSetupRecord()).toMatchObject({
			outcome: 'failed',
			step: 'deletion',
			reason: 'refused'
		});
		expect(await readTenant()).toMatchObject({ setup: 'incomplete' });
		const { leftAgain, steps } = fr.setup.progress;
		const sentence = makePageText('fr', leftAgain([steps.deletion]));
		expect(refused.page.html).not.toContain(sentence);

		// The same account opens the next update URL: Microsoft refuses again, and the page says so.
		const again = await session({ tenantId: QUARTZ.id }, TICKED, bridgeId, QUARTZ.appAdmin);

		expect(await isDeleted(cal)).toBe(false);
		expect(again.page.html).toContain(sentence);
		expect(again.page.html).toContain(makePageText('fr', fr.setup.progress.leftAgainRole));

		const finished = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(finished.before.html).toContain(`<code>${CAL.address}</code>`);
		expect(await isDeleted(cal)).toBe(true);
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		await restoreEverybody();
	});

	it('leaves the first account deleted and counted when Microsoft refuses the next, leaves the step with the two roles of the deletion, and offers only the one that remains', async () => {
		await putAllowlist([ADA, EVA, FAY]);
		const accounts = [await findGuest(CAL.address), await findGuest(DEE.address)];
		await microsoft.control.scriptSetupFault('deleteAccount', 403, 1);

		const { page } = await session({ tenantId: QUARTZ.id }, TICKED);

		const deletedOnes: string[] = [];
		for (const account of accounts) if (await isDeleted(account)) deletedOnes.push(account);
		expect(deletedOnes).toHaveLength(1);
		const [remaining] = accounts.filter((account) => !deletedOnes.includes(account));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(page.html).toContain(makeStepLine('fr', 'deletion', 'left'));
		expect(page.html).toContain(makePageText('fr', fr.setup.incomplete.deletion));
		for (const role of ['User Administrator', 'Privileged Authentication Administrator'] as const) {
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.roleNames[role]));
		}
		expect(page.html).not.toContain(makePageText('fr', fr.setup.progress.guestsKept(1)));
		expect(await readTenant()).toMatchObject({
			setup: 'incomplete',
			stepsLeft: [
				{
					step: 'deletion',
					roles: ['User Administrator', 'Privileged Authentication Administrator']
				}
			]
		});
		const record = await readLastSetupRecord();
		expect(record).toMatchObject({ outcome: 'failed', step: 'deletion', reason: 'refused' });
		expect(record.targets.filter(({ kind }) => kind === 'matrix-user')).toHaveLength(1);

		// The next update URL’s page offers the account that remains, and the one that went is not listed.
		const url = await askUpdateUrl();
		const shown = await new Browser().visit(url);
		const remainingAddress = remaining === accounts[0] ? CAL.address : DEE.address;
		const goneAddress = remaining === accounts[0] ? DEE.address : CAL.address;
		expect(shown.html).toContain(`<code>${remainingAddress}</code>`);
		expect(shown.html).not.toContain(`<code>${goneAddress}</code>`);

		const last = await session({ tenantId: QUARTZ.id }, TICKED);

		expect(await isDeleted(remaining ?? '')).toBe(true);
		expect(last.page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(await readTenant()).toMatchObject({ setup: 'done' });
		await restoreEverybody();
	});

	it(
		'traces the accounts that a session deleted before the platform stopped, from the people that its progress kept, and leaves the step to the next session',
		async () => {
			await putAllowlist([ADA, EVA, FAY]);
			const accounts = new Map([
				['cal', await findGuest(CAL.address)],
				['dee', await findGuest(DEE.address)]
			]);
			// The second deletion waits for Microsoft: the platform stops between the two.
			await microsoft.control.holdSetupCall('deleteAccount', 1);
			const { owner, answered } = await beginTenantSession(
				platform,
				microsoft,
				bridgeId,
				QUARTZ.admin,
				{ tenantId: QUARTZ.id },
				TICKED
			);
			const deletedUids = async (): Promise<string[]> => {
				const gone: string[] = [];
				for (const [uid, account] of accounts) if (await isDeleted(account)) gone.push(uid);
				return gone;
			};
			await waitUntil(async () => (await deletedUids()).length === 1, 'the first account to go');
			const [deletedUid] = await deletedUids();

			// The call that waits was sent: Microsoft goes on with it once released, though nobody is left to hear
			// the answer, so that the account it deletes is one that no record of the platform knows.
			await platform.restart();
			await microsoft.control.releaseSetupCalls();

			if (answered.location === null) throw new Error('No page follows the session');
			const page = await owner.visit(answered.location);
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.interrupted));
			expect(page.html).toContain(makeStepLine('fr', 'deletion', 'left'));
			// The record names the person of the account deleted before the stop, and no other.
			const record = await readLastSetupRecord();
			expect(record).toMatchObject({
				outcome: 'failed',
				step: 'deletion',
				reason: 'platform stopped'
			});
			expect(record.targets.filter(({ kind }) => kind === 'matrix-user')).toEqual([
				{ kind: 'matrix-user', id: `@${deletedUid}:${SERVER_NAME}`, change: 'removed' }
			]);
			expect(await readTenant()).toMatchObject({ setup: 'incomplete' });
			await restoreEverybody();
		},
		RESTART_TIMEOUT_MS
	);

	it('erases the people of the deleted accounts that the progress kept for the trace when the bridge is deleted', async () => {
		await putAllowlist([ADA, DEE, EVA, FAY]);
		await session({ tenantId: QUARTZ.id }, TICKED);
		expect(await readSetupDeletedPeople(platform.databaseUrl, bridgeId)).toEqual({
			[QUARTZ.id]: [`@cal:${SERVER_NAME}`]
		});

		const deleted = await platform.callApi('DELETE', `/bridges/${bridgeId}`);

		expect(deleted.status).toBe(200);
		expect(await readTenantAccounts(platform.databaseUrl, bridgeId)).toEqual({});
		expect(await readSetupDeletedPeople(platform.databaseUrl, bridgeId)).toEqual({
			[QUARTZ.id]: []
		});
	});
});
