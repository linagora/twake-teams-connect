import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { escapeHtml } from '../src/infra/html.js';
import {
	makeConsentRedirectUri,
	makeSignInRedirectUri
} from '../src/platform/connections/microsoft.js';
import { signAgreement } from './harness/agreements.js';
import { Browser, type Page } from './harness/browser.js';
import { getKeyCanary } from './harness/certificates.js';
import { answerOnboardingApp, followSetupPage, followToPlatform } from './harness/connections.js';
import { startFakeHomeserver, type FakeHomeserver } from './harness/fake-homeserver.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';
import { startFakeWorkplace, type FakeWorkplace } from './harness/fake-workplace.js';
import { makePageText } from './harness/page-text.js';
import { CHART_VERSION } from './harness/platform-bridge.js';
import { startPlatform, type RunningPlatform } from './harness/platform.js';
import { readTenantAccounts, setBridgeAllowlist } from './harness/postgres.js';
import { makeListLine, makeStepLine as makeSetupStepLine } from './harness/setup-page.js';

const ORGANIZATION = 'org-steps-left';
const SERVER_NAME = `${ORGANIZATION}.example.com`;

interface Tenant {
	readonly id: string;
	readonly name: string;
	readonly domain: string;
}

function makeTenant(name: string, domain: string): Tenant {
	return { id: randomUUID(), name, domain };
}

// Three partner tenants, each in a case of its own: the guest invite settings let only the users of an
// inviting role invite, and an account that gets the role finishes; the same, and a Global Administrator
// finishes; the cross-tenant access settings refuse every invitation, which no role mends.
const FABRIKAM = makeTenant('Fabrikam Partners', 'fabrikam.test');
const TAILWIND = makeTenant('Tailwind Partners', 'tailwind.test');
const LITWARE = makeTenant('Litware Partners', 'litware.test');

const fr = CATALOGUES.fr.connection;
const progress = fr.setup.progress;

interface Person {
	readonly uid: string;
	readonly address: string;
	readonly tenant: Tenant;
}

function makePerson(uid: string, tenant: Tenant): Person {
	return { uid, address: `${uid}.person@elsewhere.test`, tenant };
}

const ADA = makePerson('ada', FABRIKAM);
const GRACE = makePerson('grace', FABRIKAM);
const HEDY = makePerson('hedy', TAILWIND);
const IRIS = makePerson('iris', LITWARE);

function readLocation(page: Page): URL {
	if (page.location === null) throw new Error(`No redirect, but ${page.status}: ${page.html}`);
	return page.location;
}

function makeStepLine(
	step: keyof typeof progress.steps,
	state: keyof typeof progress.states
): string {
	return makeSetupStepLine('fr', step, state);
}

// The update URL that the page of an incomplete setup gives.
function readFinishUrl(page: Page): string | null {
	return /href="(http[^"]*\/connect\/[A-Za-z0-9_-]{43})"/.exec(page.html)?.[1] ?? null;
}

interface TracedRecord {
	readonly action: string;
	readonly outcome: string;
	readonly step: string | null;
	readonly reason: string | null;
	readonly targets: readonly { readonly kind: string; readonly id: string }[];
}

interface ViewedTenant {
	readonly id: string;
	readonly setup: string;
	readonly stepsLeft?: readonly { readonly step: string; readonly roles: readonly string[] }[];
}

describe('a tenant admin whose roles allow part of the setup gets that part done, and an update URL to finish', () => {
	let homeserver: FakeHomeserver;
	let workplace: FakeWorkplace;
	let microsoft: FakeMicrosoft;
	let platform: RunningPlatform;
	let bridgeId = '';
	// The accounts of each tenant's admin, who holds the Cloud Application Administrator role alone, and the
	// update URL that the page of each tenant's first session gave.
	const adminIds = new Map<string, string>();
	const finishUrls = new Map<string, string>();

	const adminOf = (tenant: Tenant): string => `cloud.admin@${tenant.domain}`;
	const setAllowlist = (people: readonly Person[]): Promise<void> =>
		setBridgeAllowlist(
			platform.databaseUrl,
			bridgeId,
			people.map((person) => ({
				matrixUserId: `@${person.uid}:${SERVER_NAME}`,
				email: person.address,
				tenants: [person.tenant.name]
			}))
		);
	const readRecords = async (): Promise<TracedRecord[]> =>
		(
			(await platform.callApi('GET', `/trace?organization=${ORGANIZATION}&limit=200`)).body as {
				records: TracedRecord[];
			}
		).records.reverse();
	const readTenant = async (tenant: Tenant): Promise<ViewedTenant | undefined> =>
		(
			(await platform.callApi('GET', `/bridges/${bridgeId}`)).body as {
				tenants: { partners: ViewedTenant[] };
			}
		).tenants.partners.find(({ id }) => id === tenant.id);
	const askConnection = async (): Promise<string> => {
		const asked = await platform.callApi('POST', `/bridges/${bridgeId}/connections`, {
			role: 'partner'
		});
		if (asked.status !== 201) throw new Error(`The ask answered ${asked.status}`);
		const { url } = asked.body as { url: string };
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		return url;
	};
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
	const runToItsEnd = async (url: string, account: string): Promise<Page> => {
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);
		const callback = await answerOnboardingApp(readLocation(started), account, 'accept', owner);
		await hideIssuedTokens(started, callback);
		const answered = await followToPlatform(callback, {}, owner);
		expect(answered.status).toBe(303);
		return followSetupPage(answered, owner);
	};
	// A tenant's first session, through a connection URL, as the Cloud Application Administrator.
	const connect = async (tenant: Tenant, people: readonly Person[]): Promise<Page> => {
		await setAllowlist(people);
		return runToItsEnd(await askConnection(), adminOf(tenant));
	};
	const holdsOnboardingApp = async (tenant: Tenant): Promise<boolean> =>
		(await microsoft.control.listApplications(tenant.id)).some(
			({ appId }) => appId === microsoft.onboardingApp?.clientId
		);

	beforeAll(async () => {
		homeserver = await startFakeHomeserver();
		workplace = await startFakeWorkplace(
			new Map([[ORGANIZATION, { chartVersion: CHART_VERSION, domain: SERVER_NAME }]])
		);
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		platform = await startPlatform(inject('postgresAdminUrl'), workplace, {
			settings: microsoft.platformSettings
		});
		platform.logGuard.addCanary(microsoft.clientSecret);
		if (microsoft.onboardingApp !== null) {
			platform.logGuard.addCanary(getKeyCanary(microsoft.onboardingApp.privateKeyPem));
		}
		for (const person of [ADA, GRACE, HEDY, IRIS]) platform.logGuard.addCanary(person.address);
		await microsoft.control.registerRedirectUri(makeConsentRedirectUri(platform.publicUrl));
		await microsoft.control.registerRedirectUri(makeSignInRedirectUri(platform.publicUrl));
		for (const tenant of [FABRIKAM, TAILWIND, LITWARE]) {
			await microsoft.control.addTenant(tenant.id, tenant.name, [tenant.domain]);
			// A Cloud Application Administrator consents to the onboarding app and changes the apps, and
			// invites only where the tenant lets every user.
			adminIds.set(
				tenant.name,
				await microsoft.control.addUser(tenant.id, adminOf(tenant), 'Member', [], null, false, [
					'Cloud Application Administrator'
				])
			);
			platform.logGuard.addCanary(adminOf(tenant));
		}
		// Fabrikam's and Tailwind's guest invite settings let only the users of an inviting role invite.
		await microsoft.control.blockInvitations(FABRIKAM.id, 'guest invite settings');
		await microsoft.control.blockInvitations(TAILWIND.id, 'guest invite settings');
		await microsoft.control.blockInvitations(LITWARE.id, 'cross-tenant access settings');
		// Grace has a guest account in Fabrikam already.
		await microsoft.control.addUser(FABRIKAM.id, GRACE.address, 'Guest');
		const created = await platform.callApi('POST', '/bridges', {
			organizationId: ORGANIZATION,
			serverName: SERVER_NAME,
			homeserverUrl: homeserver.url,
			twakeChatUrl: `https://chat.${SERVER_NAME}`
		});
		if (created.status !== 201) throw new Error(`The creation answered ${created.status}`);
		bridgeId = (created.body as { id: string }).id;
		await signAgreement(platform, bridgeId);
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
		expect(failures).toEqual([]);
	});

	it('plays the roles of a tenant’s accounts: one that holds the Guest Inviter role alone cannot consent to the onboarding app', async () => {
		const inviter = `inviter@${FABRIKAM.domain}`;
		await microsoft.control.addUser(FABRIKAM.id, inviter, 'Member', [], null, false, [
			'Guest Inviter'
		]);
		platform.logGuard.addCanary(inviter);
		await setAllowlist([ADA, GRACE]);
		const url = await askConnection();
		const owner = new Browser();
		const started = await owner.visit(`${url}/setup`);

		const refused = await answerOnboardingApp(readLocation(started), inviter, 'accept', owner);

		// Microsoft gives no code to an account that may not consent: its page says that an admin's approval
		// is needed, and nothing came back to the platform.
		expect(refused.location).toBeNull();
		expect(refused.status).toBe(400);
		expect(refused.html).toContain('needs admin approval');
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
	});

	it('ends the session of an admin who cannot invite with the steps that the roles allow done, the invitation left with the roles that it needs, and an update URL on the page', async () => {
		const before = (await readRecords()).length;

		const page = await connect(FABRIKAM, [ADA, GRACE]);

		for (const step of ['application', 'grant', 'requirement', 'cleanup'] as const) {
			expect(page.html).toContain(makeStepLine(step, 'done'));
		}
		for (const step of ['invitation', 'assignment'] as const) {
			expect(page.html).toContain(makeStepLine(step, 'left'));
		}
		// The page names the roles that would let the account invite, beside the step.
		const roles = [progress.roleNames['Guest Inviter'], progress.roleNames['User Administrator']];
		expect(page.html).toContain(makePageText('fr', progress.finishTitle));
		expect(page.html).toContain(makePageText('fr', progress.rolesIntro));
		expect(page.html).toContain(
			makeListLine(
				'fr',
				escapeHtml(progress.steps.invitation),
				roles.map((role) => escapeHtml(role)).join(' / ')
			)
		);
		// It gives an update URL, to open with the same account once the role acts, and says who else can.
		const finishUrl = readFinishUrl(page);
		expect(finishUrl).not.toBeNull();
		for (const text of [progress.finishWait, progress.finishOpen, progress.finishWho]) {
			expect(page.html).toContain(makePageText('fr', text));
		}
		finishUrls.set(FABRIKAM.name, finishUrl ?? '');
		platform.logGuard.addCanary(new URL(finishUrl ?? '').pathname.split('/').at(-1) ?? '');

		// The tenant is incomplete, and the organization's answer lists the step left with its roles.
		expect(await readTenant(FABRIKAM)).toMatchObject({
			setup: 'incomplete',
			stepsLeft: [{ step: 'invitation', roles: ['Guest Inviter', 'User Administrator'] }]
		});
		// Grace's account was found and assigned; Ada, whom no account carries, was not invited.
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[FABRIKAM.id] ?? [];
		expect(kept.map(({ address }) => address)).toEqual([GRACE.address]);
		expect(await microsoft.control.listInvitations(FABRIKAM.id)).toEqual([]);
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
		// The trace has the use, the update URL asked for in the name of whoever asked for the connection
		// URL, and the setup, which left the invitation for the guest invite settings.
		const records = (await readRecords()).slice(before);
		expect(
			records.map(({ action, outcome, step, reason }) => [action, outcome, step, reason])
		).toEqual([
			['connection.ask', 'done', null, null],
			['connection.use', 'done', null, null],
			['connection.ask', 'done', null, null],
			['tenant.setup', 'failed', 'invitation', 'guest invite settings']
		]);
		expect(records[2]?.targets.map(({ kind }) => kind)).toEqual(['bridge', 'tenant', 'connection']);
		// The URL is in the list of the URLs not used yet, with its tenant.
		const listed = (
			(await platform.callApi('GET', `/bridges/${bridgeId}/connections`)).body as {
				connections: { tenantId: string | null }[];
			}
		).connections;
		expect(listed.some(({ tenantId }) => tenantId === FABRIKAM.id)).toBe(true);
	}, 180_000);

	it('finishes the setup once the account holds the role, through the update URL of the page, and leaves the tenant done', async () => {
		const url = finishUrls.get(FABRIKAM.name) ?? '';
		// The same account is given the role that it lacked, and signs in again.
		await microsoft.control.setRoles(adminIds.get(FABRIKAM.name) ?? '', [
			'Cloud Application Administrator',
			'Guest Inviter'
		]);

		const page = await runToItsEnd(url, adminOf(FABRIKAM));

		for (const step of [
			'application',
			'grant',
			'invitation',
			'assignment',
			'requirement',
			'cleanup'
		] as const) {
			expect(page.html).toContain(makeStepLine(step, 'done'));
		}
		expect(page.html).toContain(makePageText('fr', fr.update.done));
		const invitations = await microsoft.control.listInvitations(FABRIKAM.id);
		expect(invitations.map(({ address }) => address)).toEqual([ADA.address]);
		const kept = (await readTenantAccounts(platform.databaseUrl, bridgeId))[FABRIKAM.id] ?? [];
		expect(kept.map(({ address }) => address).sort()).toEqual([ADA.address, GRACE.address].sort());
		expect(await readTenant(FABRIKAM)).toMatchObject({ setup: 'done' });
		expect((await readTenant(FABRIKAM))?.stepsLeft).toBeUndefined();
		expect(await holdsOnboardingApp(FABRIKAM)).toBe(false);
	}, 180_000);

	it('lets a Global Administrator open the update URL in the place of an account that lacks the role, who holds every role', async () => {
		const first = await connect(TAILWIND, [HEDY]);
		expect(first.html).toContain(makeStepLine('invitation', 'left'));
		const url = readFinishUrl(first) ?? '';
		expect(url).not.toBe('');
		platform.logGuard.addCanary(new URL(url).pathname.split('/').at(-1) ?? '');
		const global = `global.admin@${TAILWIND.domain}`;
		await microsoft.control.addUser(TAILWIND.id, global, 'Member', [], null, false, [
			'Global Administrator'
		]);
		platform.logGuard.addCanary(global);

		const page = await runToItsEnd(url, global);

		for (const step of ['invitation', 'assignment', 'requirement', 'cleanup'] as const) {
			expect(page.html).toContain(makeStepLine(step, 'done'));
		}
		expect(
			(await microsoft.control.listInvitations(TAILWIND.id)).map(({ address }) => address)
		).toEqual([HEDY.address]);
		expect(await readTenant(TAILWIND)).toMatchObject({ setup: 'done' });
	}, 180_000);

	it('gives the page an update URL where no role mends what was left, and names no role', async () => {
		const page = await connect(LITWARE, [IRIS]);

		expect(page.html).toContain(makeStepLine('invitation', 'left'));
		for (const text of [progress.rolesIntro, progress.finishOpen, progress.finishWho]) {
			expect(page.html).not.toContain(makePageText('fr', text));
		}
		expect(page.html).toContain(makePageText('fr', progress.finishTitle));
		expect(page.html).toContain(makePageText('fr', progress.finishOnceMended));
		expect(readFinishUrl(page)).not.toBeNull();
		expect(await readTenant(LITWARE)).toMatchObject({
			setup: 'incomplete',
			stepsLeft: [{ step: 'invitation', roles: [] }]
		});
	}, 180_000);
});
