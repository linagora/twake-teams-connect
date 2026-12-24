import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { loadConfidentialClient } from '../../src/config.js';
import { BRIDGE_SERVICE_NAME, makeLogger } from '../../src/infra/logger.js';
import {
	GRANT_SCOPE,
	makeTenantSetupMicrosoft,
	SESSION_SCOPES
} from '../../src/platform/connections/setup-microsoft.js';
import { makeCodeChallenge } from '../../src/product/port.js';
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
	const accounts = { admin: 'admin@contoso.test', member: 'member@contoso.test' } as const;
	await microsoft.control.addUser(tenant.id, accounts.admin, 'Member', [], null, true);
	await microsoft.control.addUser(tenant.id, accounts.member, 'Member');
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
			retry: { intervalMs: 5, limitMs: 100 }
		}),
		bridgeAppId: microsoft.clientId,
		onboardingAppId: onboarding.clientId,
		signIn: async (url, account, answer) => {
			const page = await answerOnboardingApp(url, accounts[account], answer);
			if (page.location !== null) return { kind: 'redirect', url: page.location };
			return {
				kind: 'refused',
				because: page.html.includes('needs admin approval') ? 'needs admin approval' : 'other'
			};
		},
		organization: tenant,
		listApplications: () => microsoft.control.listApplications(tenant.id),
		scriptFault: (call, status) => microsoft.control.scriptSetupFault(call, status),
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
				context.setup.makeSignInUrl({ state: 'narrow', codeChallenge: makeCodeChallenge(verifier) })
			);
			url.searchParams.set('scope', 'User.Read');
			const answer = await context.signIn(url.toString(), 'admin', 'accept');
			const code = answer.kind === 'redirect' ? answer.url.searchParams.get('code') : null;
			if (code === null) throw new Error('The sign-in gave no code');
			const opened = await context.setup.openSession({ code, codeVerifier: verifier });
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
		for (const asked of [...SESSION_SCOPES, GRANT_SCOPE]) expect(names).toContain(asked);
	});
});
