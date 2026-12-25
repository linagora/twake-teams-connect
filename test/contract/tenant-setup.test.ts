import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { loadConfidentialClient } from '../../src/config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../../src/infra/logger.js';
import {
	GRANT_SCOPE,
	INVITE_SCOPE,
	listSessionScopes,
	makeTenantSetupMicrosoft,
	SESSION_SCOPES
} from '../../src/platform/connections/setup-microsoft.js';
import { makeCodeChallenge, SIGN_IN_SCOPES } from '../../src/product/port.js';
import { makeSubmissionUrl, readForm, visit } from '../harness/browser.js';
import { answerOnboardingApp } from '../harness/connections.js';
import { startFakeMicrosoft } from '../harness/fake-microsoft.js';
import { describeTenantSetupContract, type TenantSetupContext } from './tenant-setup.js';

// The simulator plays Microsoft over HTTP, as the platform's tests do: a tenant with an admin, and a
// member who does not administer it. The redirect URI is an address nothing listens at: the suite
// reads the browser's last redirect and never follows it.
const REDIRECT_URI = 'http://127.0.0.1:9/connect/signin/callback';

async function makeSimulatedContext(): Promise<TenantSetupContext> {
	const microsoft = await startFakeMicrosoft({ onboardingApp: true });
	const onboarding = microsoft.onboardingApp;
	if (onboarding === null) throw new Error('The fake Microsoft plays no onboarding app');
	const tenant = {
		id: randomUUID(),
		name: 'Contoso',
		verifiedDomains: ['contoso.onmicrosoft.com', 'contoso.test']
	};
	await microsoft.control.addTenant(tenant.id, tenant.name, tenant.verifiedDomains);
	await microsoft.control.registerRedirectUri(REDIRECT_URI);
	const addresses = {
		admin: 'admin@contoso.test',
		deleter: 'deleter@contoso.test',
		member: 'member@contoso.test'
	} as const;
	const accounts = {
		admin: {
			id: await microsoft.control.addUser(tenant.id, addresses.admin, 'Member', [], null, true),
			address: addresses.admin
		},
		// An admin who also holds the role that deletes an account, which the admin above does not: the roles
		// that each call asks for are the simulator's own tests'.
		deleter: {
			id: await microsoft.control.addUser(tenant.id, addresses.deleter, 'Member', [], null, false, [
				'Cloud Application Administrator',
				'User Administrator'
			]),
			address: addresses.deleter
		},
		member: {
			id: await microsoft.control.addUser(tenant.id, addresses.member, 'Member'),
			address: addresses.member
		}
	} as const;
	const client = loadConfidentialClient({
		MICROSOFT_CLIENT_ID: onboarding.clientId,
		MICROSOFT_CLIENT_CERTIFICATE: onboarding.certificatePem,
		MICROSOFT_CLIENT_PRIVATE_KEY: onboarding.privateKeyPem
	});
	if (!client.ok) throw new Error('The onboarding app has no usable credential');
	return {
		setup: makeTenantSetupMicrosoft({
			client: client.value,
			authorityUrl: microsoft.authorityUrl,
			graphUrl: microsoft.graphUrl,
			redirectUri: REDIRECT_URI,
			logger: makeLogger(BRIDGE_SERVICE_NAME, 'silent'),
			// Graph is quick to answer here, so the wait for it to see a new app is short.
			retry: { intervalMs: 5, limitMs: 100 },
			assignmentRetry: { intervalMs: 5, limitMs: 100 }
		}),
		bridgeAppId: microsoft.clientId,
		onboardingAppId: onboarding.clientId,
		signIn: async (url, account, answer) => {
			const page = await answerOnboardingApp(url, accounts[account].address, answer);
			if (page.location !== null) return { kind: 'redirect', url: page.location };
			return {
				kind: 'refused',
				because: page.html.includes('needs admin approval') ? 'needs admin approval' : 'other'
			};
		},
		organization: tenant,
		accounts,
		addAccount: (address, type) => microsoft.control.addUser(tenant.id, address, type),
		assignByHand: (accountId) =>
			microsoft.control.assignByHand(tenant.id, microsoft.clientId, accountId),
		signInToBridge: async (account) => {
			const url = new URL(`/${tenant.id}/oauth2/v2.0/authorize`, microsoft.authorityUrl);
			url.search = new URLSearchParams({
				client_id: microsoft.clientId,
				response_type: 'code',
				redirect_uri: `${microsoft.authorityUrl}/signin/callback`,
				scope: SIGN_IN_SCOPES.join(' '),
				state: 'link',
				code_challenge: 'challenge',
				code_challenge_method: 'S256'
			}).toString();
			const form = readForm((await visit(url)).html, url);
			const answered = await visit(makeSubmissionUrl(form, { login: accounts[account].address }));
			if (answered.location?.searchParams.has('code') === true) return 'signed in';
			return answered.html.includes('not assigned') ? 'not assigned' : 'other';
		},
		listApplications: () => microsoft.control.listApplications(tenant.id),
		scriptFault: (call, status) => microsoft.control.scriptSetupFault(call, status),
		listInvitations: () => microsoft.control.listInvitations(tenant.id),
		blockInvitations: (blockedBy) => microsoft.control.blockInvitations(tenant.id, blockedBy),
		setGuestVisibleAfter: (milliseconds) => microsoft.control.setGuestVisibleAfter(milliseconds),
		consentIndividually: (appId, count) =>
			microsoft.control.consentIndividually(tenant.id, appId, count),
		close: () => microsoft.close()
	};
}

describeTenantSetupContract('the simulator', makeSimulatedContext);

describe("the simulator's refusal of a call that the token's permissions do not allow", () => {
	it('lets a token that reads the profile alone read the organization, and refuses it every other call, as Graph does', async () => {
		const context = await makeSimulatedContext();
		try {
			const verifier = randomUUID();
			const url = new URL(
				context.setup.makeSignInUrl({
					state: 'narrow',
					codeChallenge: makeCodeChallenge(verifier),
					scopes: listSessionScopes('home')
				})
			);
			url.searchParams.set('scope', 'User.Read');
			const answer = await context.signIn(url.toString(), 'admin', 'accept');
			const code = answer.kind === 'redirect' ? answer.url.searchParams.get('code') : null;
			if (code === null) throw new Error('The sign-in gave no code');
			const opened = await context.setup.openSession({
				code,
				codeVerifier: verifier,
				scopes: listSessionScopes('home')
			});
			if (!opened.ok) throw new Error('The code did not redeem');

			const organization = await opened.value.readOrganization();
			const found = await opened.value.findApplication(context.bridgeAppId);
			const added = await opened.value.addApplication(context.bridgeAppId);

			expect(organization.ok).toBe(true);
			expect(found).toMatchObject({ ok: false, failure: 'REFUSED' });
			expect(added).toMatchObject({ ok: false, failure: 'REFUSED' });
			opened.value.end();
		} finally {
			await context.close();
		}
	});
});

describe('the permissions the tenant setup asks for', () => {
	it('are among the eight that the registration script declares for the onboarding app', () => {
		const script = readFileSync(
			new URL('../../scripts/setup-linagora-app.ps1', import.meta.url),
			'utf8'
		);
		const declared = /\$OnboardingScopes = @\(([^)]*)\)/.exec(script)?.[1] ?? '';

		const names = [...declared.matchAll(/'([A-Za-z.]+)'/g)].map((match) => match[1] ?? '');

		expect(names).toHaveLength(8);
		for (const asked of [...SESSION_SCOPES, GRANT_SCOPE, INVITE_SCOPE]) {
			expect(names).toContain(asked);
		}
	});
});
