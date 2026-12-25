import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfidentialClient } from '../src/config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../src/infra/logger.js';
import {
	DELETE_SCOPE,
	listSessionScopes,
	makeTenantSetupMicrosoft,
	type OnboardingScope,
	type TenantSetupMicrosoft,
	type TenantSetupSession
} from '../src/platform/connections/setup-microsoft.js';
import { makeCodeChallenge, SIGN_IN_SCOPES } from '../src/product/port.js';
import type { EntraRole } from '../src/product/simulator/microsoft.js';
import { answerOnboardingApp } from './harness/connections.js';
import { startFakeMicrosoft, type FakeMicrosoft } from './harness/fake-microsoft.js';

// The simulator plays the Entra roles of a tenant's accounts: which of them may consent to the onboarding
// app's permissions, and which change an enterprise application, grant its permissions, assign an account
// to it, remove an assignment, invite a guest account and delete an account. What Microsoft answers to each role is the simulator's assumption,
// from Microsoft's pages of the roles, which a run in a tenant settles.
const REDIRECT_URI = 'http://127.0.0.1:9/connect/signin/callback';
const SCOPES = listSessionScopes('partner');

describe("the simulator's refusal of a consent or a change for want of an Entra role", () => {
	let microsoft: FakeMicrosoft;
	let setup: TenantSetupMicrosoft;
	let tenantId = '';
	const addresses = new Map<string, string>();
	const ids = new Map<string, string>();

	const holding = (name: string, roles: readonly EntraRole[]): Promise<string> => {
		const address = `${name}@contoso.test`;
		addresses.set(name, address);
		return microsoft.control.addUser(tenantId, address, 'Member', [], null, false, roles);
	};
	// The account signs in to the onboarding app, which gives a code to an account that may consent, and
	// then opens a session with it.
	const openSession = async (
		name: string,
		scopes: readonly OnboardingScope[] = SCOPES
	): Promise<TenantSetupSession | 'refused'> => {
		const verifier = randomUUID() + randomUUID();
		const url = setup.makeSignInUrl({
			state: randomUUID(),
			codeChallenge: makeCodeChallenge(verifier),
			scopes
		});
		const page = await answerOnboardingApp(url, addresses.get(name) ?? '');
		const code = page.location?.searchParams.get('code') ?? null;
		if (code === null) {
			expect(page.html).toContain('needs admin approval');
			return 'refused';
		}
		const opened = await setup.openSession({ code, codeVerifier: verifier, scopes });
		if (!opened.ok) throw new Error('The code did not redeem');
		return opened.value;
	};
	const sessionOf = async (
		name: string,
		scopes: readonly OnboardingScope[] = SCOPES
	): Promise<TenantSetupSession> => {
		const session = await openSession(name, scopes);
		if (session === 'refused') throw new Error(`${name} could not consent`);
		return session;
	};

	beforeAll(async () => {
		microsoft = await startFakeMicrosoft({ onboardingApp: true });
		const onboarding = microsoft.onboardingApp;
		if (onboarding === null) throw new Error('The fake Microsoft plays no onboarding app');
		tenantId = randomUUID();
		await microsoft.control.addTenant(tenantId, 'Contoso', ['contoso.test']);
		await microsoft.control.registerRedirectUri(REDIRECT_URI);
		const client = loadConfidentialClient({
			MICROSOFT_CLIENT_ID: onboarding.clientId,
			MICROSOFT_CLIENT_CERTIFICATE: onboarding.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: onboarding.privateKeyPem
		});
		if (!client.ok) throw new Error('The onboarding app has no usable credential');
		setup = makeTenantSetupMicrosoft({
			client: client.value,
			authorityUrl: microsoft.authorityUrl,
			graphUrl: microsoft.graphUrl,
			redirectUri: REDIRECT_URI,
			logger: makeLogger(BRIDGE_SERVICE_NAME, 'silent'),
			retry: { intervalMs: 5, limitMs: 100 },
			assignmentRetry: { intervalMs: 5, limitMs: 100 }
		});
		for (const [name, roles] of [
			['global', ['Global Administrator']],
			['cloud', ['Cloud Application Administrator']],
			['application', ['Application Administrator']],
			['privileged', ['Privileged Role Administrator']],
			['users', ['User Administrator']],
			['cloudusers', ['Cloud Application Administrator', 'User Administrator']],
			['cloudauth', ['Cloud Application Administrator', 'Privileged Authentication Administrator']],
			['inviter', ['Guest Inviter']],
			['member', []]
		] as const) {
			ids.set(name, await holding(name, roles));
		}
	}, 120_000);

	afterAll(async () => {
		await microsoft?.close();
	});

	it('gives a code to the roles that may consent to admin-restricted delegated permissions, and none to the others, whose consent page says that an admin’s approval is needed', async () => {
		for (const name of ['global', 'cloud', 'application', 'privileged']) {
			const session = await openSession(name);
			expect(session, name).not.toBe('refused');
			if (session !== 'refused') session.end();
		}
		for (const name of ['users', 'inviter', 'member']) {
			expect(await openSession(name), name).toBe('refused');
		}
	});

	it('refuses the creation, the requirement and the deletion of an enterprise application to an account that holds none of the application roles, whatever it may consent to', async () => {
		const privileged = await sessionOf('privileged');
		const cloud = await sessionOf('cloud');

		const refused = await privileged.addApplication(microsoft.clientId);
		const added = await cloud.addApplication(microsoft.clientId);
		const application = added.ok ? added.value : null;
		expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
		expect(application).not.toBeNull();
		if (application === null) return;
		expect(await privileged.requireAssignment(application)).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await cloud.requireAssignment(application)).toMatchObject({ ok: true });
		// A Privileged Role Administrator grants the permissions, which Microsoft's page allows it, and
		// does not assign an account.
		expect(await privileged.grantToAllAccounts(application, SIGN_IN_SCOPES)).toMatchObject({
			ok: true
		});
		const guest = await microsoft.control.addUser(tenantId, 'guest@elsewhere.test', 'Guest');
		expect(await privileged.assignAccount(application, { id: guest })).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await cloud.assignAccount(application, { id: guest })).toMatchObject({ ok: true });
		expect(await privileged.removeApplication(application)).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await cloud.removeApplication(application)).toMatchObject({ ok: true });
		privileged.end();
		cloud.end();
	});

	it('refuses the removal of an assignment to an account that holds no role that assigns, and the deletion of an account to one that is no User Administrator, or whose token lacks the permission', async () => {
		const guest = await microsoft.control.addUser(tenantId, 'departed@contoso.test', 'Guest');
		const cloud = await sessionOf('cloud');
		const privileged = await sessionOf('privileged');
		const added = await cloud.addApplication(microsoft.clientId);
		const application = added.ok ? added.value : null;
		expect(application).not.toBeNull();
		if (application === null) return;
		expect(await cloud.assignAccount(application, { id: guest })).toMatchObject({ ok: true });

		// A Privileged Role Administrator assigns no account, and removes no assignment: the roles that
		// assign do.
		const listed = await cloud.listAssignments(application);
		const assignment = listed.ok ? listed.value.find(({ accountId }) => accountId === guest) : null;
		expect(assignment).toBeTruthy();
		if (assignment === null || assignment === undefined) return;
		expect(await privileged.removeAssignment(application, assignment)).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await cloud.removeAssignment(application, assignment)).toMatchObject({ ok: true });
		const held = await cloud.listAssignments(application);
		expect(held.ok ? held.value : null).toEqual([]);

		// A role that changes applications deletes no account: the deletion takes a User Administrator, and the
		// permission, which a token that did not ask for it lacks, whoever its account is.
		const asked = [...SCOPES, DELETE_SCOPE];
		const cloudDeleting = await sessionOf('cloud', asked);
		const usersDeleting = await sessionOf('cloudusers', asked);
		const authDeleting = await sessionOf('cloudauth', asked);
		const usersWithout = await sessionOf('cloudusers');
		const globalWithout = await sessionOf('global');
		expect(await cloudDeleting.deleteAccount({ id: guest })).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await usersWithout.deleteAccount({ id: guest })).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		expect(await globalWithout.deleteAccount({ id: guest })).toMatchObject({
			ok: false,
			failure: 'REFUSED'
		});
		// Either role that Microsoft names for deleting a user does.
		const another = await microsoft.control.addUser(tenantId, 'departed.too@contoso.test', 'Guest');
		expect(await authDeleting.deleteAccount({ id: another })).toMatchObject({ ok: true });
		expect(await usersDeleting.deleteAccount({ id: guest })).toMatchObject({ ok: true });
		// An account that is gone is done, as the removal of an assignment that is gone is.
		expect(await usersDeleting.deleteAccount({ id: guest })).toMatchObject({ ok: true });
		expect(await cloud.removeApplication(application)).toMatchObject({ ok: true });
		for (const session of [
			cloud,
			privileged,
			cloudDeleting,
			usersDeleting,
			authDeleting,
			usersWithout,
			globalWithout
		]) {
			session.end();
		}
	});

	it('refuses an invitation to an account without an inviting role where the guest invite settings let only those invite, lets an account that holds one invite, and gives the roles of a token as it was issued', async () => {
		await microsoft.control.blockInvitations(tenantId, 'guest invite settings');
		const cloud = await sessionOf('cloud');
		const global = await sessionOf('global');
		const invitation = { address: 'first@elsewhere.test', displayName: null, tenantId };

		const refused = await cloud.inviteGuest(invitation);
		const allowed = await global.inviteGuest(invitation);

		expect(refused).toMatchObject({
			ok: false,
			failure: 'REFUSED',
			setting: 'guest invite settings'
		});
		expect(allowed).toMatchObject({ ok: true });
		// The account is given the Guest Inviter role: the token that it holds keeps the roles it was issued
		// with, and its next sign-in has the new ones.
		await microsoft.control.setRoles(ids.get('cloud') ?? '', [
			'Cloud Application Administrator',
			'Guest Inviter'
		]);
		const second = { address: 'second@elsewhere.test', displayName: null, tenantId };
		expect(await cloud.inviteGuest(second)).toMatchObject({ ok: false, failure: 'REFUSED' });
		const renewed = await sessionOf('cloud');
		expect(await renewed.inviteGuest(second)).toMatchObject({ ok: true });
		// The cross-tenant access settings refuse every invitation, whatever the roles of the account.
		await microsoft.control.blockInvitations(tenantId, 'cross-tenant access settings');
		expect(
			await global.inviteGuest({ address: 'third@elsewhere.test', displayName: null, tenantId })
		).toMatchObject({ ok: false, failure: 'REFUSED', setting: 'cross-tenant access settings' });
		await microsoft.control.blockInvitations(tenantId, null);
		cloud.end();
		global.end();
		renewed.end();
	});
});
