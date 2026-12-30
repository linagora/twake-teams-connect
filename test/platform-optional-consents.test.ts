import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { GRANT_SCOPE } from '../src/platform/connections/setup-microsoft.js';
import { EDIT_SCOPES, FILE_SCOPES, PHOTO_SCOPES, SIGN_IN_SCOPES } from '../src/product/port.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, makeBoxesSubmissionUrl, readBoxesForm, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import {
	startFakeMicrosoft,
	type BridgeLink,
	type FakeMicrosoft
} from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { PNG } from './harness/media.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import {
	beginTenantSession,
	walkTenantSession,
	type SessionAsk,
	type SessionStart
} from './harness/platform-sessions.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { makeStepLine } from './harness/setup-page.js';

// The optional permissions of the LINAGORA app's grant, which a tenant admin gives by ticking boxes on the
// page of a connection URL or of an update URL (#389, and the edits and deletions of #404): what the grant
// holds after each session, what the platform records of it, what the pages offer, and what the bridge's
// refreshes then get. The bridge of a platform runs its own simulator, so that the bridge's side is played
// here by the refresh that it makes, and by the edit and the deletion that the access it gets allows. The
// other half of the proof is the bridge's: what it does with the consent once given, taken back or never
// given, in one process and with no restart, which `test/changes-to-teams.test.ts` holds ("crosses the next
// change once the tenant consents, with no restart, and gets the notice of #160 again once it takes the
// consent back"), with the simulator's own consent in place of the session's grant.

const ORGANIZATION = 'org-consents';
const SERVER_NAME = `${ORGANIZATION}.example.com`;
const OTHER_ORGANIZATION = 'org-consents-b';
const OTHER_SERVER_NAME = `${OTHER_ORGANIZATION}.example.com`;

const PEARL = {
	id: randomUUID(),
	name: 'Pearl Partners',
	domain: 'pearl-partners.test',
	// An administrator who may change the apps of the tenant and grant them permissions, and one who may
	// also delete its accounts.
	admin: 'admin@pearl-partners.test',
	userAdmin: 'useradmin@pearl-partners.test'
};
const MIA = 'mia@pearl-partners.test';
const LEO = 'leo@pearl-partners.test';

interface Person {
	readonly uid: string;
	readonly address: string;
}

function makePerson(uid: string): Person {
	return { uid, address: `${uid}@elsewhere.test` };
}

// People of the organization's allowlist, whose guest accounts a session makes, and who then leave.
const ADA = makePerson('ada');
const CAL = makePerson('cal');
const EVA = makePerson('eva');

const fr = CATALOGUES.fr.connection;
const FILES = 'Files.Read.All';
const PHOTOS = 'User.ReadBasic.All';
const EDITS = 'Chat.ReadWrite';

describe('the optional permissions that a tenant admin gives by ticking boxes', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	let otherBridgeId = '';
	let link: BridgeLink;
	let miaId = '';
	let leoId = '';

	const session = (
		ask: SessionAsk = { tenantId: PEARL.id },
		start: SessionStart = {},
		forBridge: string = bridgeId,
		admin: string = PEARL.admin
	): Promise<{ readonly before: Page; readonly page: Page }> =>
		walkTenantSession(platform, microsoft, forBridge, admin, ask, start);
	// The permissions that the LINAGORA app's grant for every account holds in the tenant.
	const readGrant = async (): Promise<readonly string[]> => {
		const held = (await microsoft.control.listApplications(PEARL.id)).find(
			({ appId }) => appId === microsoft.clientId
		);
		return (held?.grants ?? [])
			.filter(({ consentType }) => consentType === 'AllPrincipals')
			.flatMap(({ scope }) => scope.split(' '))
			.filter((scope) => scope !== '');
	};
	const putAllowlist = async (people: readonly Person[]): Promise<void> => {
		for (const person of people) homeserver.knowAccount(`@${person.uid}:${SERVER_NAME}`);
		const put = await platform.callApi(
			'PUT',
			`/bridges/${bridgeId}/allowlist`,
			people.map((person) => ({
				matrixUserId: `@${person.uid}:${SERVER_NAME}`,
				email: person.address,
				tenants: [PEARL.name]
			}))
		);
		if (put.status !== 200) throw new Error(`The allowlist answered ${String(put.status)}`);
	};
	// The object id of the guest account that a session invited at the address, the last one.
	const findGuest = async (address: string): Promise<string> => {
		const last = (await microsoft.control.listInvitations(PEARL.id))
			.filter((invitation) => invitation.address === address)
			.at(-1);
		if (last === undefined) throw new Error(`No guest account was invited at ${address}`);
		return last.invitedUserId;
	};
	const isDeleted = async (accountId: string): Promise<boolean> => {
		const held = (await microsoft.control.listAccounts(PEARL.id)).find(
			({ id }) => id === accountId
		);
		if (held === undefined) throw new Error(`The tenant never held ${accountId}`);
		return held.isDeleted;
	};
	const readTenant = async (
		forBridge: string = bridgeId
	): Promise<
		{ readonly setup: string; readonly optionalConsents?: readonly string[] } | undefined
	> =>
		(
			(await platform.callApi('GET', `/bridges/${forBridge}`)).body as {
				tenants: {
					partners: { id: string; setup: string; optionalConsents?: string[] }[];
				};
			}
		).tenants.partners.find(({ id }) => id === PEARL.id);
	// What the platform recorded of the tenant's optional permissions, as the organization's answer tells them.
	const readRecord = async (forBridge: string = bridgeId): Promise<readonly string[] | undefined> =>
		(await readTenant(forBridge))?.optionalConsents;
	const askUpdateUrl = async (forBridge: string = bridgeId): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${forBridge}/connections`, {
			tenantId: PEARL.id
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${String(asked.status)}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
	const hasBox = (html: string, name: string): boolean =>
		html.includes(`<input type="checkbox" name="${name}" value="1">`);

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
		for (const address of [
			PEARL.admin,
			PEARL.userAdmin,
			MIA,
			LEO,
			ADA.address,
			CAL.address,
			EVA.address
		]) {
			platform.logGuard.addCanary(address);
		}
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		await microsoft.control.addTenant(PEARL.id, PEARL.name, [PEARL.domain]);
		await microsoft.control.addUser(PEARL.id, PEARL.admin, 'Member', [], null, true);
		await microsoft.control.addUser(PEARL.id, PEARL.userAdmin, 'Member', [], null, true, [
			'Cloud Application Administrator',
			'User Administrator'
		]);
		// Two members of the tenant: one whose account links to the bridge, and one with a profile photo.
		miaId = await microsoft.control.addUser(PEARL.id, MIA, 'Member');
		leoId = await microsoft.control.addUser(PEARL.id, LEO, 'Member');
		await microsoft.control.setPhoto(leoId, PNG, 'image/png');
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
		// The first session of the tenant, through the form of the connection URL's page with no box ticked.
		await session({ role: 'partner' }, { ticked: [] });
		// A person of the tenant links to the bridge: Microsoft lets the accounts assigned to the app in.
		await microsoft.control.assignByHand(PEARL.id, microsoft.clientId, miaId);
		link = await microsoft.linkAsBridge(PEARL.id, MIA);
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

	it('gave the first session of the tenant, whose boxes were unticked, no permission beyond the six, and recorded none, which a link made then cannot use for files or photos', async () => {
		expect([...(await readGrant())].sort()).toEqual([...SIGN_IN_SCOPES].sort());
		expect(await readRecord()).toEqual([]);
		expect((await readTenant())?.setup).toBe('done');
		expect(await microsoft.refreshAsBridge(link, FILE_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		expect(await microsoft.refreshAsBridge(link, PHOTO_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		expect(await microsoft.refreshAsBridge(link, EDIT_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		// The link's refresh token still serves.
		expect((await microsoft.refreshAsBridge(link, SIGN_IN_SCOPES)).ok).toBe(true);
	});

	it('offers every box on the page of a connection URL, unticked and in the page’s form, beside the way by hand, and answers the plain link with its redirect', async () => {
		const asked = await platform.callApi('POST', `/bridges/${otherBridgeId}/connections`, {
			role: 'partner'
		});
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		const owner = new Browser();

		const shown = await owner.visit(url);
		const plain = await owner.visit(`${url}/setup`);

		const path = new URL(url).pathname;
		expect(shown.html).toContain(makePageText('fr', fr.optional.title));
		expect(shown.html).toContain(makePageText('fr', fr.optional.intro));
		expect(shown.html).toContain(makePageText('fr', fr.optional.unticked));
		for (const [name, scope] of [
			['files', FILES],
			['photos', PHOTOS],
			['edits', EDITS]
		] as const) {
			expect(hasBox(shown.html, name)).toBe(true);
			expect(shown.html).toContain(`<code>${scope}</code>`);
			expect(shown.html).toContain(makePageText('fr', fr.optional.consents[name].label));
			expect(shown.html).toContain(makePageText('fr', fr.optional.consents[name].text));
		}
		// The boxes follow the order of the list, the edits last.
		const at = (name: string): number => shown.html.indexOf(`name="${name}"`);
		expect(at('files')).toBeLessThan(at('photos'));
		expect(at('photos')).toBeLessThan(at('edits'));
		expect(shown.html).toContain(`<form method="get" action="${path}/setup">`);
		expect(shown.html).toContain('<input type="hidden" name="form" value="setup">');
		expect(shown.html).toContain(`<a href="${path}/consent">`);
		// A connection URL's session grants the app its permissions anyway: the page says nothing of asking.
		expect(shown.html).not.toContain(makePageText('fr', fr.optional.grantNote));
		expect(shown.headers.get('content-security-policy')).toContain("form-action 'self'");
		expect(plain.status).toBe(302);
	});

	it('gives the permission of a ticked box to a link made before the session, asks for the permission to grant, keeps the six, adds nothing for a box left unticked, and records what the grant holds', async () => {
		const url = await askUpdateUrl();
		const shown = await new Browser().visit(url);
		expect(shown.html).toContain(makePageText('fr', fr.optional.grantNote));
		expect(shown.html).toContain(makePageText('fr', fr.optional.intro));
		expect(shown.html).not.toContain('Déjà données');

		const { started, answered, owner } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			PEARL.admin,
			{ url },
			{ ticked: ['files'] }
		);
		const page = await followSetupPage(answered, owner);

		expect(started.location?.searchParams.get('scope')).toContain(GRANT_SCOPE);
		const held = await readGrant();
		expect(held).toContain(FILES);
		expect(held).not.toContain(PHOTOS);
		for (const scope of SIGN_IN_SCOPES) expect(held).toContain(scope);
		expect(await readRecord()).toEqual(['files']);
		expect((await readTenant())?.setup).toBe('done');
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.optionalHeld('fichiers')));
		// The bridge's refresh for the files gets the access, the one for the photos still does not, and the
		// link's refresh token serves throughout.
		const files = await microsoft.refreshAsBridge(link, FILE_SCOPES);
		expect(files.ok).toBe(true);
		if (files.ok) expect(microsoft.canReadFilesAsBridge(files.accessToken)).toBe(true);
		expect(await microsoft.refreshAsBridge(link, PHOTO_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		expect(await microsoft.refreshAsBridge(link, EDIT_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
	});

	it('offers only the boxes not recorded as given, names the others, and takes no scope name from the request, nor a word that is already given', async () => {
		const url = await askUpdateUrl();
		const owner = new Browser();
		const shown = await owner.visit(url);
		expect(hasBox(shown.html, 'photos')).toBe(true);
		expect(hasBox(shown.html, 'edits')).toBe(true);
		expect(hasBox(shown.html, 'files')).toBe(false);
		expect(shown.html).toContain(makePageText('fr', fr.optional.given('fichiers')));

		// A browser may send whatever it likes: `files` is given already, and a scope name is no box.
		const form = readBoxesForm(shown.html, new URL(url));
		// A word that is given already asks nothing, though a browser sends it: with no other box ticked, the
		// sign-in does not ask for the permission to grant.
		const alone = makeBoxesSubmissionUrl(form, []);
		alone.searchParams.set('files', '1');
		const aloneStarted = await owner.submit(alone);
		expect(aloneStarted.status).toBe(200);
		expect(aloneStarted.location?.searchParams.get('scope')).not.toContain(GRANT_SCOPE);
		const sent = makeBoxesSubmissionUrl(form, ['photos']);
		sent.searchParams.set('files', '1');
		sent.searchParams.set('Mail.Read.All', '1');
		sent.searchParams.set('scope', 'Mail.Read.All');
		const started = await owner.submit(sent);
		expect(started.status).toBe(200);
		expect(started.location).not.toBeNull();
		const callback = await answerOnboardingApp(
			started.location ?? '',
			PEARL.admin,
			'accept',
			owner
		);
		await followSetupPage(await followToPlatform(callback, {}, owner), owner);

		const held = await readGrant();
		expect(held).toContain(PHOTOS);
		expect(held).not.toContain('Mail.Read.All');
		expect(await readRecord()).toEqual(['files', 'photos']);
		const photos = await microsoft.refreshAsBridge(link, PHOTO_SCOPES);
		expect(photos.ok).toBe(true);
		if (photos.ok) expect(await microsoft.readPhotoAsBridge(photos.accessToken, leoId)).toBe(200);
		expect((await microsoft.refreshAsBridge(link, FILE_SCOPES)).ok).toBe(true);
		// The photos' and the files' boxes gave nothing to edit with.
		expect(await microsoft.refreshAsBridge(link, EDIT_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
	});

	it('gives the permission to edit and delete of its box alone, keeps the others, records it, and has the bridge’s next refresh for it get an access that edits and deletes its account’s messages, where the one before the session got none, with no restart', async () => {
		const chat = await microsoft.control.createChat('oneOnOne', [miaId, leoId]);
		const written = await microsoft.control.postMessage(chat.id, miaId, '<p>Avant</p>');
		// Before the session the bridge's refresh for the edits fails and the link's refresh token serves:
		// the access of the sign-in's permissions edits and deletes nothing, so that the bridge answers the
		// change with the notice of #160.
		expect(await microsoft.refreshAsBridge(link, EDIT_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		const signedIn = await microsoft.refreshAsBridge(link, SIGN_IN_SCOPES);
		if (!signedIn.ok) throw new Error('The link did not refresh');
		expect(microsoft.canEditAsBridge(signedIn.accessToken)).toBe(false);
		expect(
			await microsoft.editAsBridge(signedIn.accessToken, chat.id, written.messageId, 'Refusé')
		).toBe(403);
		expect(await microsoft.deleteAsBridge(signedIn.accessToken, chat.id, written.messageId)).toBe(
			403
		);
		const url = await askUpdateUrl();
		const owner = new Browser();
		const shown = await owner.visit(url);
		expect(hasBox(shown.html, 'edits')).toBe(true);
		expect(hasBox(shown.html, 'files')).toBe(false);
		expect(hasBox(shown.html, 'photos')).toBe(false);
		expect(shown.html).toContain(`<code>${EDITS}</code>`);
		expect(shown.html).toContain(makePageText('fr', fr.optional.consents.edits.text));

		// Words that are given already ask nothing, though a browser sends them: with the edits unticked,
		// the sign-in does not ask for the permission to grant.
		const form = readBoxesForm(shown.html, new URL(url));
		const alone = makeBoxesSubmissionUrl(form, []);
		alone.searchParams.set('files', '1');
		alone.searchParams.set('photos', '1');
		const aloneStarted = await owner.submit(alone);
		expect(aloneStarted.location?.searchParams.get('scope')).not.toContain(GRANT_SCOPE);
		const ticked = makeBoxesSubmissionUrl(form, ['edits']);
		ticked.searchParams.set('files', '1');
		ticked.searchParams.set('photos', '1');
		const started = await owner.submit(ticked);
		expect(started.location?.searchParams.get('scope')).toContain(GRANT_SCOPE);
		const callback = await answerOnboardingApp(
			started.location ?? '',
			PEARL.admin,
			'accept',
			owner
		);
		const page = await followSetupPage(await followToPlatform(callback, {}, owner), owner);

		// The grant gains the permission and loses nothing, and the record holds the word.
		expect([...(await readGrant())].sort()).toEqual(
			[...SIGN_IN_SCOPES, FILES, PHOTOS, EDITS].sort()
		);
		expect(await readRecord()).toEqual(['files', 'photos', 'edits']);
		expect(page.html).toContain(
			makePageText(
				'fr',
				fr.setup.progress.optionalHeld('fichiers, photos, modifications et suppressions')
			)
		);
		// The same link, the same bridge, nothing restarted: its next refresh for the edits gets the
		// access, and the next edit and the next deletion of the account's message reach the chat.
		const after = await microsoft.refreshAsBridge(link, EDIT_SCOPES);
		if (!after.ok) throw new Error('The refresh for the edits failed after the session');
		expect(microsoft.canEditAsBridge(after.accessToken)).toBe(true);
		expect(
			await microsoft.editAsBridge(after.accessToken, chat.id, written.messageId, 'Après')
		).toBe(204);
		const edited = (await microsoft.control.listMessages(chat.id)).find(
			({ id }) => id === written.messageId
		);
		expect(edited?.body.content).toBe('<p>Après</p>');
		expect(await microsoft.deleteAsBridge(after.accessToken, chat.id, written.messageId)).toBe(204);
		expect(
			(await microsoft.control.listMessageTimes(chat.id)).get(written.messageId)?.deletedDateTime
		).not.toBeNull();
		// The other two permissions serve as before.
		expect((await microsoft.refreshAsBridge(link, FILE_SCOPES)).ok).toBe(true);
		expect((await microsoft.refreshAsBridge(link, PHOTO_SCOPES)).ok).toBe(true);
	});

	it('shows no box once every permission is recorded, only the plain link and the line that names them, and a session through the link adds nothing', async () => {
		const url = await askUpdateUrl();
		const shown = await new Browser().visit(url);

		expect(shown.html).not.toContain('<form');
		expect(shown.html).toContain(
			makePageText('fr', fr.optional.given('fichiers, photos, modifications et suppressions'))
		);
		expect(shown.html).not.toContain(makePageText('fr', fr.optional.intro));
		expect(shown.headers.get('content-security-policy')).toContain("form-action 'none'");
		const grant = [...(await readGrant())].sort();

		await session({ url });

		expect([...(await readGrant())].sort()).toEqual(grant);
		expect(await readRecord()).toEqual(['files', 'photos', 'edits']);
	});

	it('offers the box of the edits again once a session read the grant after the permission was taken back in Entra, where the bridge’s refresh for it fails meanwhile and the link keeps serving', async () => {
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [EDITS]);

		// The bridge's next edit asks for the access and gets none, which the notice of #160 answers, and the
		// link's own refresh token serves throughout.
		expect(await microsoft.refreshAsBridge(link, EDIT_SCOPES)).toEqual({
			ok: false,
			error: 'consent_required'
		});
		expect((await microsoft.refreshAsBridge(link, SIGN_IN_SCOPES)).ok).toBe(true);
		// The record is the last session's: no page offers the box before a session read the grant.
		expect(await readRecord()).toEqual(['files', 'photos', 'edits']);
		expect(hasBox((await new Browser().visit(await askUpdateUrl())).html, 'edits')).toBe(false);

		await session();

		expect(await readRecord()).toEqual(['files', 'photos']);
		const offered = await new Browser().visit(await askUpdateUrl());
		expect(hasBox(offered.html, 'edits')).toBe(true);
		expect(hasBox(offered.html, 'files')).toBe(false);
		expect(hasBox(offered.html, 'photos')).toBe(false);
	});

	it('follows a tick of an optional permission only from the page’s own form, as it does the tick of every box, and starts nothing otherwise', async () => {
		// The files are taken back by hand, and a session records what the grant holds.
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [FILES]);
		await session();
		expect(await readRecord()).toEqual(['photos']);
		const url = await askUpdateUrl();
		const owner = new Browser();
		const shown = await owner.visit(url);
		expect(hasBox(shown.html, 'files')).toBe(true);
		const ticked = makeBoxesSubmissionUrl(readBoxesForm(shown.html, new URL(url)), ['files']);

		for (const site of ['none', 'cross-site', 'same-site']) {
			const refused = await owner.visit(ticked, { 'sec-fetch-site': site });
			expect(refused.status, site).toBe(303);
			expect(refused.location?.pathname, site).toBe(new URL(url).pathname);
			expect(refused.location?.search, site).toBe('');
			expect(refused.headers.getSetCookie(), site).toEqual([]);
		}
		const started = await owner.submit(ticked);
		expect(started.status).toBe(200);
		expect(started.location?.searchParams.get('scope')).toContain(GRANT_SCOPE);
		// A box ticked in the address of a connection URL’s page is held to the same rule.
		const asked = await platform.callApi('POST', `/bridges/${otherBridgeId}/connections`, {
			role: 'partner'
		});
		const connection = (asked.body as { url: string }).url;
		platform.logGuard.addCanary(new URL(connection).pathname.split('/').at(-1) ?? '');
		const outside = await owner.visit(`${connection}/setup?form=setup&photos=1`, {
			'sec-fetch-site': 'cross-site'
		});
		expect(outside.status).toBe(303);
		expect(outside.location?.pathname).toBe(new URL(connection).pathname);
	});

	it('reads the grant at each session and records what it holds, a permission given or taken back by hand included, which the page that follows offers or stops offering', async () => {
		// The state the previous test left: the grant holds the photos, and so does the record.
		expect(await readRecord()).toEqual(['photos']);
		await microsoft.control.grantToAllByHand(PEARL.id, microsoft.clientId, [FILES]);

		// A session with no box ticked reads the grant, and the record follows it, with no write.
		const given = await session();

		expect(await readRecord()).toEqual(['files', 'photos']);
		expect(given.page.html).toContain(
			makePageText('fr', fr.setup.progress.optionalHeld('fichiers, photos'))
		);
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [PHOTOS]);

		await session();

		expect(await readRecord()).toEqual(['files']);
		const offered = await new Browser().visit(await askUpdateUrl());
		expect(hasBox(offered.html, 'photos')).toBe(true);
		expect(hasBox(offered.html, 'files')).toBe(false);
		// Put the photos back for what follows.
		await microsoft.control.grantToAllByHand(PEARL.id, microsoft.clientId, [PHOTOS]);
		await session();
		expect(await readRecord()).toEqual(['files', 'photos']);
	});

	it('leaves the record and the step as they are, and logs the refusal by its ids, where Microsoft refuses the read of the grant that a session with no box makes', async () => {
		const recorded = [...((await readRecord()) ?? [])];
		const logged = platform.findLogLines('grant not read').length;
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [FILES]);
		await microsoft.control.scriptSetupFault('grant', 403);

		const { page } = await session();

		// The grant lost the files, and the record that the refused read could not follow still holds them.
		expect(await readGrant()).not.toContain(FILES);
		expect(await readRecord()).toEqual(recorded);
		expect((await readTenant())?.setup).toBe('done');
		expect(page.html).toContain(makeStepLine('fr', 'grant', 'done'));
		const lines = platform.findLogLines('grant not read');
		expect(lines).toHaveLength(logged + 1);
		expect(lines.at(-1)).toMatchObject({ adapterFailure: 'REFUSED' });
		expect(JSON.stringify(lines.at(-1))).not.toContain(PEARL.admin);
		// The next session reads it, and the record follows.
		await session();
		expect(await readRecord()).toEqual(['photos']);
	});

	it('leaves the step grant with its roles where Microsoft refuses the write, records nothing, offers the box again on the page of the update URL that finishes it, and gives the permission there', async () => {
		expect(await readRecord()).toEqual(['photos']);
		await microsoft.control.scriptSetupFault('grant', 403);

		const { page } = await session({ tenantId: PEARL.id }, { ticked: ['files'] });

		expect(page.html).toContain(makeStepLine('fr', 'grant', 'left'));
		expect(page.html).toContain(
			makePageText('fr', fr.setup.progress.roleNames['Privileged Role Administrator'])
		);
		expect(await readRecord()).toEqual(['photos']);
		expect(await readGrant()).not.toContain(FILES);
		expect((await readTenant())?.setup).toBe('incomplete');
		const finish = /<a href="([^"]+\/connect\/[^"]+)"><code>/.exec(page.html)?.[1];
		if (finish === undefined) throw new Error('The page gave no update URL');
		const offered = await new Browser().visit(finish);
		expect(hasBox(offered.html, 'files')).toBe(true);
		// The step that was left makes the page list the permission to grant already, so that its boxes do not
		// say that a tick adds it.
		expect(offered.html).toContain(`<code>${GRANT_SCOPE}</code>`);
		expect(offered.html).not.toContain(makePageText('fr', fr.optional.grantNote));

		await session({ url: finish }, { ticked: ['files'] });

		expect(await readGrant()).toContain(FILES);
		expect(await readRecord()).toEqual(['files', 'photos']);
		expect((await readTenant())?.setup).toBe('done');
	});

	it('gives the box of the deletion and two of the permissions together in one session, in the order of the page, deletes the guest accounts that were listed, and records what the grant holds', async () => {
		// Two people of the allowlist get a guest account, and one of them leaves; the grant lost both permissions.
		await putAllowlist([ADA, CAL]);
		await session();
		const guest = await findGuest(ADA.address);
		await putAllowlist([CAL]);
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [FILES, PHOTOS]);
		await session();
		expect(await readRecord()).toEqual([]);

		const { before, started, owner, answered } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			PEARL.userAdmin,
			{ tenantId: PEARL.id },
			{ ticked: ['deleteGuests', 'files', 'photos'] }
		);
		const page = await followSetupPage(answered, owner);

		// The page puts the changes waiting first, then the accounts to delete, then the permissions, then the button.
		const at = (sentence: string): number => before.html.indexOf(makePageText('fr', sentence));
		expect(at(fr.update.changesTitle)).toBeGreaterThan(-1);
		expect(at(fr.update.changesTitle)).toBeLessThan(at(fr.update.deleteTitle));
		expect(at(fr.update.deleteTitle)).toBeLessThan(at(fr.optional.title));
		expect(at(fr.optional.title)).toBeLessThan(before.html.indexOf('type="submit"'));
		expect(before.html).toContain(`<code>${ADA.address}</code>`);
		// One sign-in asks for the permission to delete and the permission to grant, and gives all three.
		const asked = started.location?.searchParams.get('scope') ?? '';
		expect(asked).toContain('User.DeleteRestore.All');
		expect(asked).toContain(GRANT_SCOPE);
		expect(await isDeleted(guest)).toBe(true);
		expect([...(await readGrant())].sort()).toEqual([...SIGN_IN_SCOPES, FILES, PHOTOS].sort());
		expect(await readRecord()).toEqual(['files', 'photos']);
		expect((await readTenant())?.setup).toBe('done');
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.deleted(1)));
		expect(page.html).toContain(
			makePageText('fr', fr.setup.progress.optionalHeld('fichiers, photos'))
		);
	});

	it('records the permissions given where the deletion that the same session was asked for is refused, and leaves only the deletion as a step with its roles', async () => {
		await putAllowlist([CAL, EVA]);
		await session();
		const guest = await findGuest(EVA.address);
		await putAllowlist([CAL]);
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [FILES, PHOTOS]);
		await session();
		expect(await readRecord()).toEqual([]);

		// The administrator may change the apps and grant, and may not delete an account.
		const { before, page } = await session(
			{ tenantId: PEARL.id },
			{ ticked: ['deleteGuests', 'files'] }
		);

		expect(before.html).toContain(`<code>${EVA.address}</code>`);
		expect(await isDeleted(guest)).toBe(false);
		expect(await readGrant()).toContain(FILES);
		expect(await readGrant()).not.toContain(PHOTOS);
		expect(await readRecord()).toEqual(['files']);
		expect(page.html).toContain(makeStepLine('fr', 'deletion', 'left'));
		expect(page.html).toContain(makeStepLine('fr', 'grant', 'done'));
		expect(page.html).toContain(makePageText('fr', fr.setup.progress.optionalHeld('fichiers')));
		for (const role of ['User Administrator', 'Privileged Authentication Administrator'] as const) {
			expect(page.html).toContain(makePageText('fr', fr.setup.progress.roleNames[role]));
		}
		expect(await readTenant()).toMatchObject({ setup: 'incomplete', optionalConsents: ['files'] });

		// The administrator who may delete finishes it, and the permission that was given stays given.
		await session({ tenantId: PEARL.id }, { ticked: ['deleteGuests'] }, bridgeId, PEARL.userAdmin);
		expect(await isDeleted(guest)).toBe(true);
		expect(await readRecord()).toEqual(['files']);
		expect((await readTenant())?.setup).toBe('done');
		// Put the photos back for what follows.
		await microsoft.control.grantToAllByHand(PEARL.id, microsoft.clientId, [PHOTOS]);
		await session();
		expect(await readRecord()).toEqual(['files', 'photos']);
	});

	it('knows the permissions that another organization’s session gave in the same tenant, whose grant it shares, from the first session that reads it', async () => {
		// The other organization connects the same tenant: the app is one, and so is its grant.
		await session({ role: 'partner' }, { ticked: [] }, otherBridgeId);

		expect(await readRecord(otherBridgeId)).toEqual(['files', 'photos']);
		expect(await readRecord()).toEqual(['files', 'photos']);
		// Its page names what the grant holds, and offers the one permission that nobody gave.
		const offered = await new Browser().visit(await askUpdateUrl(otherBridgeId));
		expect(hasBox(offered.html, 'files')).toBe(false);
		expect(hasBox(offered.html, 'photos')).toBe(false);
		expect(hasBox(offered.html, 'edits')).toBe(true);

		// A record is each organization's own, and holds what its last session read: where the first organization
		// reads the grant after the photos went, the other one's says what it read before.
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [PHOTOS]);
		await session();
		expect(await readRecord()).toEqual(['files']);
		expect(await readRecord(otherBridgeId)).toEqual(['files', 'photos']);
		await session({ tenantId: PEARL.id }, {}, otherBridgeId);
		expect(await readRecord(otherBridgeId)).toEqual(['files']);
	});

	it('gives the three permissions of the boxes ticked at once, whatever the order of the query, from a grant that holds none of them, and records the words in the order of the list', async () => {
		// The files are taken back by hand, and a session reads a grant that holds the six alone.
		await microsoft.control.revokeFromAllByHand(PEARL.id, microsoft.clientId, [FILES]);
		await session();
		expect(await readRecord()).toEqual([]);
		expect([...(await readGrant())].sort()).toEqual([...SIGN_IN_SCOPES].sort());

		const { started, answered, owner } = await beginTenantSession(
			platform,
			microsoft,
			bridgeId,
			PEARL.admin,
			{ tenantId: PEARL.id },
			{ ticked: ['edits', 'photos', 'files'] }
		);
		const page = await followSetupPage(answered, owner);

		expect(started.location?.searchParams.get('scope')).toContain(GRANT_SCOPE);
		expect([...(await readGrant())].sort()).toEqual(
			[...SIGN_IN_SCOPES, FILES, PHOTOS, EDITS].sort()
		);
		expect(await readRecord()).toEqual(['files', 'photos', 'edits']);
		expect(page.html).toContain(
			makePageText(
				'fr',
				fr.setup.progress.optionalHeld('fichiers, photos, modifications et suppressions')
			)
		);
		for (const scopes of [FILE_SCOPES, PHOTO_SCOPES, EDIT_SCOPES]) {
			expect((await microsoft.refreshAsBridge(link, scopes)).ok).toBe(true);
		}
	});
});
