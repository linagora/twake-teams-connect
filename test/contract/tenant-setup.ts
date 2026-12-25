import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
	GRANT_SCOPE,
	SESSION_SCOPES,
	type TenantSetupMicrosoft,
	type TenantSetupSession
} from '../../src/platform/connections/setup-microsoft.js';
import { makeCodeChallenge, SIGN_IN_SCOPES, type AdapterResult } from '../../src/product/port.js';
import type { SetupCall } from '../../src/product/simulator/microsoft.js';
import type { HeldApplication } from '../harness/simulator.js';

// What the sign-in page does with an account: it sends the browser back to the app, with a code or
// with an error, or it refuses the account, as it does one that may not consent to the permissions.
export type SignInAnswer =
	| { readonly kind: 'redirect'; readonly url: URL }
	| { readonly kind: 'refused'; readonly because: 'needs admin approval' | 'other' };

// What the contract suite of a tenant setup needs from the Microsoft under test and from its
// tenant: the setup's own calls, made as a tenant admin signs in, and what the tenant holds once
// they were made. The simulator plays it over HTTP in CI, and Graph does by hand, with a person to
// sign each account in when its page opens.
export interface TenantSetupContext {
	readonly setup: TenantSetupMicrosoft;
	// The LINAGORA app's client id, which the setup adds to the tenant, and the onboarding app's.
	readonly bridgeAppId: string;
	readonly onboardingAppId: string;
	// Signs the account in on the sign-in page and gives the tenant admin's answer to its consent
	// page.
	readonly signIn: (
		url: string,
		account: 'admin' | 'member',
		answer: 'accept' | 'decline'
	) => Promise<SignInAnswer>;
	// The tenant's name and verified domains, as its organization lists them.
	readonly organization: {
		readonly id: string;
		readonly name: string;
		readonly verifiedDomains: readonly string[];
	};
	// The enterprise applications the tenant holds, each with its grants and the accounts assigned.
	readonly listApplications: () => Promise<readonly HeldApplication[]>;
	// The tenant's two accounts: the one that administers it, and a member, each by its object id and
	// by the address that Graph finds it under.
	readonly accounts: {
		readonly admin: { readonly id: string; readonly address: string };
		readonly member: { readonly id: string; readonly address: string };
	};
	// Makes another account of the tenant, and gives its object id, or null where the target cannot.
	readonly addAccount: ((address: string, type: 'Member' | 'Guest') => Promise<string>) | null;
	// A tenant admin who assigns an account to the LINAGORA app by hand, or null where the target
	// cannot.
	readonly assignByHand: ((accountId: string) => Promise<void>) | null;
	// Signs the account in to the LINAGORA app, as an internal user does to link: Microsoft lets it
	// in, or refuses it because it is not assigned to an app that requires assignment. Null where the
	// target cannot.
	readonly signInToBridge:
		((account: 'admin' | 'member') => Promise<'signed in' | 'not assigned' | 'other'>) | null;
	// Has Microsoft refuse the next call of the setup, or null where the target cannot.
	readonly scriptFault: ((call: SetupCall, status: number) => Promise<void>) | null;
	// Has accounts of the tenant consent to the app each for themselves alone, which gives the app a
	// grant for each, or null where the target cannot.
	readonly consentIndividually: ((appId: string, count: number) => Promise<void>) | null;
	readonly close: () => Promise<void>;
}

// The grants of an application fill more than one page of Graph's answer past this number.
const MORE_THAN_A_PAGE = 25;

// Answers of 400 that outlast the wait of a session that has just added an app.
const LASTING_REFUSAL = 60;

function expectOk<T extends object | null>(result: AdapterResult<T>): T {
	if (!result.ok) throw new Error(`The call failed with ${result.failure}`);
	return result.value;
}

function findHeld(held: readonly HeldApplication[], appId: string): HeldApplication | null {
	return held.find((application) => application.appId === appId) ?? null;
}

export function describeTenantSetupContract(
	name: string,
	makeContext: () => Promise<TenantSetupContext>
): void {
	describe(`the tenant setup's calls, against ${name}`, () => {
		// Each case starts from a tenant with nothing of the apps in it: a new context makes one.
		async function withSession(
			run: (session: TenantSetupSession, context: TenantSetupContext) => Promise<void>
		): Promise<void> {
			const context = await makeContext();
			try {
				const verifier = randomUUID() + randomUUID();
				const url = context.setup.makeSignInUrl({
					state: randomUUID(),
					codeChallenge: makeCodeChallenge(verifier)
				});
				const answer = await context.signIn(url, 'admin', 'accept');
				const code = answer.kind === 'redirect' ? answer.url.searchParams.get('code') : null;
				if (code === null) throw new Error('The sign-in gave no code');
				const session = expectOk(await context.setup.openSession({ code, codeVerifier: verifier }));
				try {
					await run(session, context);
				} finally {
					session.end();
				}
			} finally {
				await context.close();
			}
		}

		it("asks for the session's permissions and no offline_access, and redeems the code with the app's certificate for a token that reads the tenant's organization", async () => {
			const context = await makeContext();
			try {
				const url = new URL(
					context.setup.makeSignInUrl({ state: 'state', codeChallenge: makeCodeChallenge('v') })
				);

				const asked = url.searchParams.get('scope')?.split(' ');

				expect(url.pathname).toBe('/organizations/oauth2/v2.0/authorize');
				expect(url.searchParams.get('client_id')).toBe(context.onboardingAppId);
				expect(asked).toEqual([...SESSION_SCOPES, GRANT_SCOPE]);
				expect(asked).not.toContain('offline_access');
			} finally {
				await context.close();
			}
			await withSession(async (session, tenant) => {
				const organization = expectOk(await session.readOrganization());

				expect(organization.id.toLowerCase()).toBe(tenant.organization.id);
				expect(organization.displayName).toBe(tenant.organization.name);
				expect(organization.verifiedDomains).toEqual(tenant.organization.verifiedDomains);
			});
		});

		it('sends the browser back with access_denied and no code when the tenant admin declines the consent page', async () => {
			const context = await makeContext();
			try {
				const url = context.setup.makeSignInUrl({
					state: 'declined-state',
					codeChallenge: makeCodeChallenge('v')
				});

				const answer = await context.signIn(url, 'admin', 'decline');

				if (answer.kind !== 'redirect') throw new Error('The page refused the account');
				expect(answer.url.searchParams.get('error')).toBe('access_denied');
				expect(answer.url.searchParams.get('state')).toBe('declined-state');
				expect(answer.url.searchParams.has('code')).toBe(false);
			} finally {
				await context.close();
			}
		});

		it("gives no code to an account that may not consent to the onboarding app's permissions, and says it needs an admin's approval", async () => {
			const context = await makeContext();
			try {
				const url = context.setup.makeSignInUrl({
					state: 'member-state',
					codeChallenge: makeCodeChallenge('v')
				});

				const answer = await context.signIn(url, 'member', 'accept');

				expect(answer).toEqual({ kind: 'refused', because: 'needs admin approval' });
			} finally {
				await context.close();
			}
		});

		it('adds the LINAGORA app to a tenant that holds none, and finds it after', async () => {
			await withSession(async (session, tenant) => {
				const absent = expectOk(await session.findApplication(tenant.bridgeAppId));
				const added = expectOk(await session.addApplication(tenant.bridgeAppId));
				const found = expectOk(await session.findApplication(tenant.bridgeAppId));

				expect(absent).toBeNull();
				expect(added.appId).toBe(tenant.bridgeAppId);
				expect(found).toEqual(added);
				expect(findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.id).toBe(added.id);
			});
		});

		it("refuses to add the app twice, and an app that no registration names, as Graph's service principals", async () => {
			await withSession(async (session, tenant) => {
				await session.addApplication(tenant.bridgeAppId);

				const twice = await session.addApplication(tenant.bridgeAppId);
				const unknown = await session.addApplication(randomUUID());

				expect(twice).toMatchObject({ ok: false, failure: 'REFUSED' });
				expect(unknown).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('grants the six permissions to every account of the tenant, and the same grant twice leaves it as it is', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));

				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));
				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants;
				expect(grants).toHaveLength(1);
				expect(grants?.[0]).toMatchObject({
					consentType: 'AllPrincipals',
					principalId: null,
					resource: '00000003-0000-0000-c000-000000000000'
				});
				expect(grants?.[0]?.scope.split(' ').sort()).toEqual([...SIGN_IN_SCOPES].sort());
			});
		});

		it('adds the permissions a grant lacks to the grant of the tenant, and takes none away', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));

				expectOk(await session.grantToAllAccounts(application, ['Chat.Read', 'Chat.Create']));

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants;
				expect(grants).toHaveLength(1);
				expect(grants?.[0]?.scope.split(' ').sort()).toEqual([
					'Chat.Create',
					'Chat.Read',
					'User.Read'
				]);
			});
		});

		it("finds the tenant's grant past the pages of the grants that accounts made for themselves, and widens it instead of making a second", async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.consentIndividually === null) {
					return testContext.skip('The target cannot have accounts consent for themselves');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.consentIndividually(tenant.bridgeAppId, MORE_THAN_A_PAGE);
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));

				expectOk(await session.grantToAllAccounts(application, ['Chat.Read', 'Chat.Create']));

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants ?? [];
				const forEveryone = grants.filter(({ consentType }) => consentType === 'AllPrincipals');
				expect(grants).toHaveLength(MORE_THAN_A_PAGE + 1);
				expect(forEveryone).toHaveLength(1);
				expect(forEveryone[0]?.scope.split(' ').sort()).toEqual([
					'Chat.Create',
					'Chat.Read',
					'User.Read'
				]);
			});
		});

		it('waits for Graph to see an app that it has just added, and makes the grant when Graph answers 400 or 404 at first', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.scriptFault('grant', 400);
				await tenant.scriptFault('grant', 404);

				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants;
				expect(grants).toHaveLength(1);
				expect(grants?.[0]?.scope.split(' ').sort()).toEqual([...SIGN_IN_SCOPES].sort());
			});
		});

		it('gives up on an app that it has just added when Graph goes on answering 400', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				for (let answered = 0; answered < LASTING_REFUSAL; answered += 1) {
					await tenant.scriptFault('grant', 400);
				}

				const refused = await session.grantToAllAccounts(application, SIGN_IN_SCOPES);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('does not wait at a 403, which Graph does not answer for an object that it does not see yet', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.scriptFault('grant', 403);

				const refused = await session.grantToAllAccounts(application, SIGN_IN_SCOPES);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('does not wait for an app that it did not add', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null || tenant.consentIndividually === null) {
					return testContext.skip('The target cannot script faults or have accounts consent');
				}
				await tenant.consentIndividually(tenant.bridgeAppId, 1);
				const held = expectOk(await session.findApplication(tenant.bridgeAppId));
				if (held === null) throw new Error('The tenant holds no LINAGORA app');
				await tenant.scriptFault('grant', 400);

				const refused = await session.grantToAllAccounts(held, SIGN_IN_SCOPES);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('finds the accounts of the tenant that carry an address, none, one or several, and finds none of another tenant', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.addAccount === null) return testContext.skip('The target cannot add an account');
				const sameAddress = 'twin@contoso.test';
				const member = await tenant.addAccount(sameAddress, 'Member');
				const guest = await tenant.addAccount(sameAddress, 'Guest');

				const found = expectOk(await session.findAccounts(tenant.accounts.member.address));
				const several = expectOk(await session.findAccounts(sameAddress));
				const none = expectOk(await session.findAccounts('nobody@contoso.test'));
				const quoted = expectOk(await session.findAccounts("o'brien@contoso.test"));

				expect(found).toEqual([{ id: tenant.accounts.member.id }]);
				expect(several.map(({ id }) => id).sort()).toEqual([member, guest].sort());
				expect(none).toEqual([]);
				expect(quoted).toEqual([]);
			});
		});

		it('assigns an account to the LINAGORA app, which lets every account in until the app requires assignment, then only the accounts assigned', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.signInToBridge === null) {
					return testContext.skip('The target cannot sign an account in to the app');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));
				const before = expectOk(await session.listAssignedPrincipals(application));

				expectOk(await session.assignAccount(application, tenant.accounts.member));
				const assigned = expectOk(await session.listAssignedPrincipals(application));
				const letIn = [await tenant.signInToBridge('member'), await tenant.signInToBridge('admin')];
				expectOk(await session.requireAssignment(application));
				const held = findHeld(await tenant.listApplications(), tenant.bridgeAppId);
				const afterRequirement = [
					await tenant.signInToBridge('member'),
					await tenant.signInToBridge('admin')
				];

				expect(application.assignmentRequired).toBe(false);
				expect([...before]).toEqual([]);
				expect([...assigned]).toEqual([tenant.accounts.member.id]);
				expect(letIn).toEqual(['signed in', 'signed in']);
				expect(held?.assignmentRequired).toBe(true);
				expect(held?.assignedAccountIds).toEqual([tenant.accounts.member.id]);
				expect(afterRequirement).toEqual(['signed in', 'not assigned']);
				const read = expectOk(await session.findApplication(tenant.bridgeAppId));
				expect(read?.assignmentRequired).toBe(true);
			});
		});

		it('refuses the assignment of an account that the app already holds, which is why the assignments are read first', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.assignAccount(application, tenant.accounts.member));

				const second = await session.assignAccount(application, tenant.accounts.member);

				expect(second).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('reads the assignments of an app past the first page of them', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.addAccount === null || tenant.assignByHand === null) {
					return testContext.skip('The target cannot add accounts and assign them by hand');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				const ids = [tenant.accounts.member.id];
				for (let made = 0; made < MORE_THAN_A_PAGE; made += 1) {
					const id = await tenant.addAccount(`person-${made}@contoso.test`, 'Member');
					ids.push(id);
					await tenant.assignByHand(id);
				}
				expectOk(await session.assignAccount(application, tenant.accounts.member));

				const assigned = expectOk(await session.listAssignedPrincipals(application));

				expect([...assigned].sort()).toEqual([...ids].sort());
			});
		});

		it('waits for Graph to see an app that it has just added, for its assignments and its requirement', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.scriptFault('assign', 400);
				await tenant.scriptFault('requireAssignment', 404);

				const assigned = await session.assignAccount(application, tenant.accounts.member);
				const required = await session.requireAssignment(application);

				expect(assigned.ok).toBe(true);
				expect(required.ok).toBe(true);
			});
		});

		it('does not wait for an app that it did not add, whose assignment Graph refuses once', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null || tenant.consentIndividually === null) {
					return testContext.skip('The target cannot script faults or have accounts consent');
				}
				await tenant.consentIndividually(tenant.bridgeAppId, 1);
				const held = expectOk(await session.findApplication(tenant.bridgeAppId));
				if (held === null) throw new Error('The tenant holds no LINAGORA app');
				await tenant.scriptFault('assign', 400);

				const refused = await session.assignAccount(held, tenant.accounts.member);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('deletes the onboarding app from the tenant, which leaves the session its token, and deletes the LINAGORA app', async () => {
			await withSession(async (session, tenant) => {
				const bridge = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(bridge, SIGN_IN_SCOPES));
				const onboarding = expectOk(await session.findApplication(tenant.onboardingAppId));
				if (onboarding === null) throw new Error('The tenant holds no onboarding app');

				expectOk(await session.removeApplication(onboarding));

				expect(findHeld(await tenant.listApplications(), tenant.onboardingAppId)).toBeNull();
				// The session's token goes on working, which is why the deletion comes last.
				expect(expectOk(await session.findApplication(tenant.bridgeAppId))).toEqual(bridge);
				expectOk(await session.removeApplication(bridge));
				expect(findHeld(await tenant.listApplications(), tenant.bridgeAppId)).toBeNull();
				expect(await session.removeApplication(bridge)).toMatchObject({
					ok: false,
					failure: 'NOT_FOUND'
				});
			});
		});

		it("reports the refusal of a call as REFUSED and a failure of Microsoft's as TRANSIENT, each once", async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				await tenant.scriptFault('addApplication', 403);
				await tenant.scriptFault('findApplication', 503);

				const refused = await session.addApplication(tenant.bridgeAppId);
				const failed = await session.findApplication(tenant.bridgeAppId);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
				expect(failed).toMatchObject({ ok: false, failure: 'TRANSIENT' });
				expectOk(await session.addApplication(tenant.bridgeAppId));
			});
		});

		it('refuses every call once the session ended', async () => {
			await withSession(async (session, tenant) => {
				session.end();

				const refused = await session.findApplication(tenant.bridgeAppId);

				expect(refused).toMatchObject({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			});
		});
	});
}
