import { randomUUID } from 'node:crypto';
import { describe, expect, it, type TestContext } from 'vitest';

import {
	DELETE_SCOPE,
	GRANT_SCOPE,
	INVITE_SCOPE,
	listSessionScopes,
	SESSION_SCOPES,
	type EnterpriseApplication,
	type HeldAssignment,
	type OnboardingScope,
	type TenantSetupMicrosoft,
	type TenantSetupSession
} from '../../src/platform/connections/setup-microsoft.js';
import type { ConnectionRole } from '../../src/platform/schema.js';
import { makeCodeChallenge, SIGN_IN_SCOPES, type AdapterResult } from '../../src/product/port.js';
import type { SetupCall } from '../../src/product/simulator/microsoft.js';
import type { HeldApplication, HeldInvitation, InvitationBlock } from '../harness/simulator.js';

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
		account: 'admin' | 'deleter' | 'member',
		answer: 'accept' | 'decline'
	) => Promise<SignInAnswer>;
	// The tenant's name and verified domains, as its organization lists them.
	readonly organization: {
		readonly id: string;
		readonly name: string;
		readonly verifiedDomains: readonly string[];
	};
	// The address that the cases invite as a guest account: no account of the tenant carries it, and
	// it is outside the tenant's verified domains.
	readonly guestAddress: string;
	// The enterprise applications the tenant holds, each with its grants and the accounts assigned.
	readonly listApplications: () => Promise<readonly HeldApplication[]>;
	// The tenant's accounts: the one that administers it, one that administers it and holds the role that
	// deletes an account, and a member, each by its object id and by the address that Graph finds it under.
	readonly accounts: {
		readonly admin: { readonly id: string; readonly address: string };
		readonly deleter: { readonly id: string; readonly address: string };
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
	// The invitations that the sessions made in the tenant, or null where the target cannot say: Graph
	// lists none.
	readonly listInvitations: (() => Promise<readonly HeldInvitation[]>) | null;
	// Has the tenant's settings refuse every invitation as the block says, or no longer, or null where
	// the target cannot.
	readonly blockInvitations: ((blockedBy: InvitationBlock | null) => Promise<void>) | null;
	// How long after its invitation a guest account stays unseen by the assignments of an app, or null
	// where the target cannot: Graph sets it, and it was 1 s at most, then 6 to 7 s, in the runs.
	readonly setGuestVisibleAfter: ((milliseconds: number) => Promise<void>) | null;
	// Has accounts of the tenant consent to the app each for themselves alone, which gives the app a
	// grant for each, or null where the target cannot.
	readonly consentIndividually: ((appId: string, count: number) => Promise<void>) | null;
	readonly close: () => Promise<void>;
}

// The grants of an application fill more than one page of Graph's answer past this number.
const MORE_THAN_A_PAGE = 25;

// Answers of 400 that outlast the wait of a session that has just added an app.
const LASTING_REFUSAL = 60;

// The simulator's guest address, which its context gives the cases: no account of its tenant carries it.
export const SIMULATED_GUEST_ADDRESS = 'guest@fabrikam.test';

function expectOk<T extends object | null>(result: AdapterResult<T>): T {
	if (!result.ok) throw new Error(`The call failed with ${result.failure}`);
	return result.value;
}

// The object ids of the accounts that the application is assigned to.
async function listAssignedIds(
	session: TenantSetupSession,
	application: EnterpriseApplication
): Promise<Set<string>> {
	return new Set(
		expectOk(await session.listAssignments(application)).map(({ accountId }) => accountId)
	);
}

// The assignments that the account holds to the application.
async function findAssignmentsOf(
	session: TenantSetupSession,
	application: EnterpriseApplication,
	account: { readonly id: string }
): Promise<HeldAssignment[]> {
	return expectOk(await session.listAssignments(application)).filter(
		({ accountId }) => accountId === account.id
	);
}

function findHeld(held: readonly HeldApplication[], appId: string): HeldApplication | null {
	return held.find((application) => application.appId === appId) ?? null;
}

// What a run of the suite says of itself beyond what its context holds.
export interface TenantSetupSuiteOptions {
	// The role of the tenant that the run is of: a case about the other role leaves out, and a case about
	// none asks for the permissions of this role's session. A run that plays every case, as the
	// simulator's does, names none.
	readonly role?: ConnectionRole;
	// Why the run leaves out the cases that watch a page of Microsoft's, where another run holds them.
	readonly pageCasesLeftOutBecause?: string;
}

// A session that opens at its first call, so that a case that leaves out before it makes one asks no
// one to sign in.
function makeLazySession(open: () => Promise<TenantSetupSession>): TenantSetupSession {
	let opened: Promise<TenantSetupSession> | null = null;
	const get = (): Promise<TenantSetupSession> => (opened ??= open());
	return {
		readOrganization: async () => (await get()).readOrganization(),
		findApplication: async (appId) => (await get()).findApplication(appId),
		addApplication: async (appId) => (await get()).addApplication(appId),
		grantToAllAccounts: async (application, scopes) =>
			(await get()).grantToAllAccounts(application, scopes),
		readGrantedScopes: async (application) => (await get()).readGrantedScopes(application),
		removeApplication: async (application) => (await get()).removeApplication(application),
		findAccounts: async (address) => (await get()).findAccounts(address),
		listAssignments: async (application) => (await get()).listAssignments(application),
		inviteGuest: async (invitation) => (await get()).inviteGuest(invitation),
		assignAccount: async (application, account) =>
			(await get()).assignAccount(application, account),
		removeAssignment: async (application, assignment) =>
			(await get()).removeAssignment(application, assignment),
		deleteAccount: async (account) => (await get()).deleteAccount(account),
		requireAssignment: async (application) => (await get()).requireAssignment(application),
		// A session that no call opened has no token to drop.
		end: () => {
			opened?.then(
				(session) => session.end(),
				() => undefined
			);
		}
	};
}

export function describeTenantSetupContract(
	name: string,
	makeContext: () => Promise<TenantSetupContext>,
	options: TenantSetupSuiteOptions = {}
): void {
	const runRole = options.role ?? null;
	describe(`the tenant setup's calls, against ${name}`, () => {
		// A case about one role leaves out of a run of the other.
		function skipOutsideRole(testContext: TestContext, role: ConnectionRole): void {
			testContext.skip(
				runRole !== null && runRole !== role,
				`This run is of a ${runRole} tenant, and the case is about a ${role} tenant's session`
			);
		}

		function skipPageCase(testContext: TestContext): void {
			const reason = options.pageCasesLeftOutBecause;
			testContext.skip(reason !== undefined, reason);
		}

		// Each case starts from a tenant with nothing of the apps in it: a new context makes one.
		async function withSession(
			run: (session: TenantSetupSession, context: TenantSetupContext) => Promise<void>,
			// The role of the session's tenant: the run's, where the case is about none.
			role: ConnectionRole = runRole ?? 'home',
			// The permissions that a session asks for beyond its role's, as an update session does.
			more: readonly OnboardingScope[] = [],
			// The account that signs in: the one that holds the role that deletes an account where a case does.
			as: 'admin' | 'deleter' = 'admin'
		): Promise<void> {
			const context = await makeContext();
			try {
				const scopes = [...listSessionScopes(role), ...more];
				const session = makeLazySession(async () => {
					const verifier = randomUUID() + randomUUID();
					const url = context.setup.makeSignInUrl({
						state: randomUUID(),
						codeChallenge: makeCodeChallenge(verifier),
						scopes
					});
					const answer = await context.signIn(url, as, 'accept');
					const code = answer.kind === 'redirect' ? answer.url.searchParams.get('code') : null;
					if (code === null) throw new Error('The sign-in gave no code');
					return expectOk(
						await context.setup.openSession({ code, codeVerifier: verifier, scopes })
					);
				});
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
					context.setup.makeSignInUrl({
						state: 'state',
						codeChallenge: makeCodeChallenge('v'),
						scopes: listSessionScopes('home')
					})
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

		it("asks a partner tenant's session for the right to invite guests, and no other session, and for no right over teams", async () => {
			const context = await makeContext();
			try {
				const ask = (role: ConnectionRole): string[] =>
					new URL(
						context.setup.makeSignInUrl({
							state: 'state',
							codeChallenge: makeCodeChallenge('v'),
							scopes: listSessionScopes(role)
						})
					).searchParams
						.get('scope')
						?.split(' ') ?? [];

				const home = ask('home');
				const partner = ask('partner');

				expect(home).not.toContain(INVITE_SCOPE);
				expect(partner).toEqual([...home, INVITE_SCOPE]);
				expect(partner).toEqual(listSessionScopes('partner'));
				expect(partner.filter((scope) => /^(Team|Group|Channel)/.test(scope))).toEqual([]);
			} finally {
				await context.close();
			}
		});

		it('sends the browser back with consent_required and no code when the tenant admin declines the consent page', async (testContext) => {
			skipPageCase(testContext);
			const context = await makeContext();
			try {
				const url = context.setup.makeSignInUrl({
					state: 'declined-state',
					codeChallenge: makeCodeChallenge('v'),
					scopes: listSessionScopes('home')
				});

				const answer = await context.signIn(url, 'admin', 'decline');

				if (answer.kind !== 'redirect') throw new Error('The page refused the account');
				expect(answer.url.searchParams.get('error')).toBe('consent_required');
				expect(answer.url.searchParams.get('state')).toBe('declined-state');
				expect(answer.url.searchParams.has('code')).toBe(false);
			} finally {
				await context.close();
			}
		});

		it("gives no code to an account that may not consent to the onboarding app's permissions, and says it needs an admin's approval", async (testContext) => {
			skipPageCase(testContext);
			const context = await makeContext();
			try {
				const url = context.setup.makeSignInUrl({
					state: 'member-state',
					codeChallenge: makeCodeChallenge('v'),
					scopes: listSessionScopes('home')
				});

				const answer = await context.signIn(url, 'member', 'accept');

				expect(answer).toEqual({ kind: 'refused', because: 'needs admin approval' });
			} finally {
				await context.close();
			}
		});

		// The two cases that sign an account in to the LINAGORA app come with the others that watch a
		// page of Microsoft's, so that a person who signs in by hand does all of it in the first minutes.
		it('assigns an account to the LINAGORA app, which lets every account in until the app requires assignment, then only the accounts assigned', async (testContext) => {
			skipPageCase(testContext);
			await withSession(async (session, tenant) => {
				if (tenant.signInToBridge === null) {
					return testContext.skip('The target cannot sign an account in to the app');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));
				const before = await listAssignedIds(session, application);

				expectOk(await session.assignAccount(application, tenant.accounts.member));
				const assigned = await listAssignedIds(session, application);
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

		it('removes the assignment of an account, which then signs in no more where the app requires assignment, and none of the other accounts', async (testContext) => {
			skipPageCase(testContext);
			await withSession(async (session, tenant) => {
				if (tenant.signInToBridge === null) {
					return testContext.skip('The target cannot sign an account in to the app');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));
				expectOk(await session.assignAccount(application, tenant.accounts.member));
				expectOk(await session.assignAccount(application, tenant.accounts.admin));
				expectOk(await session.requireAssignment(application));
				const before = await tenant.signInToBridge('member');
				const [assignment, ...others] = await findAssignmentsOf(
					session,
					application,
					tenant.accounts.member
				);
				if (assignment === undefined) throw new Error('The member holds no assignment');

				expectOk(await session.removeAssignment(application, assignment));
				const held = await listAssignedIds(session, application);
				const after = [await tenant.signInToBridge('member'), await tenant.signInToBridge('admin')];

				expect(others).toEqual([]);
				expect(before).toBe('signed in');
				expect([...held]).toEqual([tenant.accounts.admin.id]);
				expect(after).toEqual(['not assigned', 'signed in']);
			});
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

		it('adds the LINAGORA app with the tag by which the Entra admin center lists it', async () => {
			await withSession(async (session, tenant) => {
				await session.addApplication(tenant.bridgeAppId);

				const held = findHeld(await tenant.listApplications(), tenant.bridgeAppId);

				expect(held?.tags).toContain('WindowsAzureActiveDirectoryIntegratedApp');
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

				const created = expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));
				const again = expectOk(await session.grantToAllAccounts(application, SIGN_IN_SCOPES));

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants;
				expect(grants).toHaveLength(1);
				expect(grants?.[0]).toMatchObject({
					consentType: 'AllPrincipals',
					principalId: null,
					resource: '00000003-0000-0000-c000-000000000000'
				});
				const held = grants?.[0]?.scope.split(' ').sort();
				expect(held).toEqual([...SIGN_IN_SCOPES].sort());
				// The creation and the call that adds nothing each say what the grant holds.
				expect(created.toSorted()).toEqual(held);
				expect(again.toSorted()).toEqual(held);
			});
		});

		it('adds the permissions a grant lacks to the grant of the tenant, and takes none away', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));

				const widened = expectOk(
					await session.grantToAllAccounts(application, ['Chat.Read', 'Chat.Create'])
				);

				const grants = findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.grants;
				expect(grants).toHaveLength(1);
				const held = grants?.[0]?.scope.split(' ').sort();
				expect(held).toEqual(['Chat.Create', 'Chat.Read', 'User.Read']);
				// The update answers with nothing: the call says what the grant holds from what it read and added.
				expect(widened.toSorted()).toEqual(held);
			});
		});

		it('says what the grant holds, which is more than the call asked for where the grant held more', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));
				expectOk(await session.grantToAllAccounts(application, ['Chat.Create']));

				const asked = expectOk(await session.grantToAllAccounts(application, ['User.Read']));

				const held = findHeld(await tenant.listApplications(), tenant.bridgeAppId)
					?.grants[0]?.scope.split(' ')
					.sort();
				expect(held).toEqual(['Chat.Create', 'Chat.Read', 'User.Read']);
				expect(asked.toSorted()).toEqual(held);
			});
		});

		it('reads the permissions that the grant for every account holds, and none where there is no grant', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));

				const before = expectOk(await session.readGrantedScopes(application));
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));
				const given = expectOk(await session.readGrantedScopes(application));
				expectOk(await session.grantToAllAccounts(application, ['Chat.Read', 'Chat.Create']));
				const widened = expectOk(await session.readGrantedScopes(application));

				expect(before).toEqual([]);
				expect(given.toSorted()).toEqual(['Chat.Read', 'User.Read']);
				expect(widened.toSorted()).toEqual(['Chat.Create', 'Chat.Read', 'User.Read']);
			});
		});

		it("reads the tenant's grant past the pages of the grants that accounts made for themselves, and none of theirs", async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.consentIndividually === null) {
					return testContext.skip('The target cannot have accounts consent for themselves');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.grantToAllAccounts(application, ['User.Read', 'Chat.Read']));
				await tenant.consentIndividually(tenant.bridgeAppId, MORE_THAN_A_PAGE);

				const crowded = expectOk(await session.readGrantedScopes(application));

				expect(crowded.toSorted()).toEqual(['Chat.Read', 'User.Read']);
			});
		});

		it('says what a refused read of the grants is, as Graph refuses it', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.scriptFault('grant', 403);

				const refused = await session.readGrantedScopes(application);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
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

		it('refuses the assignment of an account that the app already holds, which is why the assignments are read first', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.assignAccount(application, tenant.accounts.member));

				const second = await session.assignAccount(application, tenant.accounts.member);

				expect(second).toMatchObject({ ok: false, failure: 'REFUSED' });
			});
		});

		it('takes the removal of an assignment that is gone as done, whether it is removed again or its tenant admin removed it by hand', async () => {
			await withSession(async (session, tenant) => {
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.assignAccount(application, tenant.accounts.member));
				const [assignment] = await findAssignmentsOf(session, application, tenant.accounts.member);
				if (assignment === undefined) throw new Error('The member holds no assignment');
				expectOk(await session.removeAssignment(application, assignment));

				const again = await session.removeAssignment(application, assignment);

				expect(again).toEqual({ ok: true, value: null });
				expect([...(await listAssignedIds(session, application))]).toEqual([]);
			});
		});

		it('takes a 404 on the deletion of an assignment as done, which an assignment removed between the listing and the call answers', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				expectOk(await session.assignAccount(application, tenant.accounts.member));
				const [assignment] = await findAssignmentsOf(session, application, tenant.accounts.member);
				if (assignment === undefined) throw new Error('The member holds no assignment');
				await tenant.scriptFault('unassign', 404);

				const answered = await session.removeAssignment(application, assignment);

				expect(answered).toEqual({ ok: true, value: null });
			});
		});

		it('removes an assignment that lies past the first page of them', async (testContext) => {
			await withSession(async (session, tenant) => {
				if (tenant.addAccount === null || tenant.assignByHand === null) {
					return testContext.skip('The target cannot add accounts and assign them by hand');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				const ids: string[] = [];
				for (let made = 0; made < MORE_THAN_A_PAGE; made += 1) {
					const id = await tenant.addAccount(`person-${made}@contoso.test`, 'Member');
					ids.push(id);
					await tenant.assignByHand(id);
				}
				const last = ids.at(-1);
				if (last === undefined) throw new Error('No account was made');
				const [assignment] = await findAssignmentsOf(session, application, { id: last });
				if (assignment === undefined) throw new Error('The listing does not reach the last one');

				expectOk(await session.removeAssignment(application, assignment));

				expect([...(await listAssignedIds(session, application))].sort()).toEqual(
					ids.slice(0, -1).sort()
				);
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

				const assigned = await listAssignedIds(session, application);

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

		it('invites a guest account at the address, under the name given and without Microsoft’s message, which the address then finds', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				if (tenant.listInvitations === null) {
					return testContext.skip('The target cannot list the invitations');
				}

				const invited = expectOk(
					await session.inviteGuest({
						address: tenant.guestAddress,
						displayName: 'Ada Lovelace',
						tenantId: tenant.organization.id
					})
				);

				const found = expectOk(await session.findAccounts(tenant.guestAddress));
				// The invitation made the account, which is pending until its person signs in.
				expect(invited.isNew).toBe(true);
				expect(found).toEqual([invited.account]);
				const made = await tenant.listInvitations();
				expect(made).toHaveLength(1);
				expect(made[0]).toMatchObject({
					address: tenant.guestAddress,
					displayName: 'Ada Lovelace',
					invitedUserId: invited.account.id,
					sendInvitationMessage: false
				});
				expect(made[0]?.redirectUrl).toContain(tenant.organization.id);
			}, 'partner');
		});

		it('invites a guest account under no name where the directory gave none, which Microsoft fills with the address', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				const invited = expectOk(
					await session.inviteGuest({
						address: tenant.guestAddress,
						displayName: null,
						tenantId: tenant.organization.id
					})
				);

				expect(expectOk(await session.findAccounts(tenant.guestAddress))).toEqual([
					invited.account
				]);
			}, 'partner');
		});

		it('refuses the invitation of a home tenant’s session, whose token lacks the right to invite, as a refusal for a role or a setting', async (testContext) => {
			skipOutsideRole(testContext, 'home');
			await withSession(async (session, tenant) => {
				const refused = await session.inviteGuest({
					address: tenant.guestAddress,
					displayName: null,
					tenantId: tenant.organization.id
				});

				expect(refused).toEqual({
					ok: false,
					failure: 'REFUSED',
					setting: 'guest invite settings'
				});
			}, 'home');
		});

		it('names the setting of the tenant that refuses an invitation, where the refusal says it, and none where it does not', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				if (tenant.blockInvitations === null) {
					return testContext.skip('The target cannot have its settings refuse invitations');
				}
				const invite = (): ReturnType<TenantSetupSession['inviteGuest']> =>
					session.inviteGuest({
						address: tenant.guestAddress,
						displayName: null,
						tenantId: tenant.organization.id
					});

				await tenant.blockInvitations('guest invite settings');
				const byInvitationSettings = await invite();
				await tenant.blockInvitations('cross-tenant access settings');
				const byCrossTenantSettings = await invite();
				await tenant.blockInvitations('unrecognized');
				const byAnother = await invite();
				await tenant.blockInvitations(null);
				const allowed = await invite();

				expect(byInvitationSettings).toEqual({
					ok: false,
					failure: 'REFUSED',
					setting: 'guest invite settings'
				});
				expect(byCrossTenantSettings).toEqual({
					ok: false,
					failure: 'REFUSED',
					setting: 'cross-tenant access settings'
				});
				expect(byAnother).toEqual({ ok: false, failure: 'REFUSED', setting: null });
				expect(allowed.ok).toBe(true);
			}, 'partner');
		});

		it('reports an invitation that Microsoft failed as TRANSIENT, with no setting', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				if (tenant.scriptFault === null) return testContext.skip('The target cannot script faults');
				await tenant.scriptFault('invite', 503);

				const failed = await session.inviteGuest({
					address: tenant.guestAddress,
					displayName: null,
					tenantId: tenant.organization.id
				});

				expect(failed).toEqual({ ok: false, failure: 'TRANSIENT', setting: null });
			}, 'partner');
		});

		it('waits for Graph to see a guest account that it has just invited, and assigns it once it does', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				if (tenant.setGuestVisibleAfter === null) {
					return testContext.skip('The target cannot set how long Graph takes to see a guest');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.setGuestVisibleAfter(50);
				const guest = expectOk(
					await session.inviteGuest({
						address: tenant.guestAddress,
						displayName: null,
						tenantId: tenant.organization.id
					})
				);

				const assigned = await session.assignAccount(application, guest.account);

				expect(assigned.ok).toBe(true);
				expect(
					findHeld(await tenant.listApplications(), tenant.bridgeAppId)?.assignedAccountIds
				).toEqual([guest.account.id]);
			}, 'partner');
		});

		it('gives up on a guest account that Graph goes on not seeing, and waits for none that it did not invite', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(async (session, tenant) => {
				if (tenant.setGuestVisibleAfter === null || tenant.addAccount === null) {
					return testContext.skip('The target cannot set how long Graph takes to see a guest');
				}
				const application = expectOk(await session.addApplication(tenant.bridgeAppId));
				await tenant.setGuestVisibleAfter(60_000);
				const guest = expectOk(
					await session.inviteGuest({
						address: tenant.guestAddress,
						displayName: null,
						tenantId: tenant.organization.id
					})
				);

				const refused = await session.assignAccount(application, guest.account);
				const member = await session.assignAccount(application, tenant.accounts.member);

				expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
				expect(member.ok).toBe(true);
			}, 'partner');
		});

		it('deletes a guest account that it invited, which the address then finds no more, and keeps the other accounts', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(
				async (session, tenant) => {
					const invited = expectOk(
						await session.inviteGuest({
							address: tenant.guestAddress,
							displayName: 'Ada Lovelace',
							tenantId: tenant.organization.id
						})
					);

					expectOk(await session.deleteAccount(invited.account));

					expect(expectOk(await session.findAccounts(tenant.guestAddress))).toEqual([]);
					expect(expectOk(await session.findAccounts(tenant.accounts.member.address))).toEqual([
						{ id: tenant.accounts.member.id }
					]);
				},
				'partner',
				[DELETE_SCOPE],
				'deleter'
			);
		});

		it('refuses the deletion of an account to a session that did not ask for the right to, and deletes nothing', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(
				async (session, tenant) => {
					const invited = expectOk(
						await session.inviteGuest({
							address: tenant.guestAddress,
							displayName: null,
							tenantId: tenant.organization.id
						})
					);

					const refused = await session.deleteAccount(invited.account);

					expect(refused).toMatchObject({ ok: false, failure: 'REFUSED' });
					expect(expectOk(await session.findAccounts(tenant.guestAddress))).toEqual([
						invited.account
					]);
				},
				'partner',
				[],
				'deleter'
			);
		});

		it('takes the deletion of an account that is gone as done, as a tenant admin who deleted it by hand leaves it', async (testContext) => {
			skipOutsideRole(testContext, 'partner');
			await withSession(
				async (session, tenant) => {
					const invited = expectOk(
						await session.inviteGuest({
							address: tenant.guestAddress,
							displayName: null,
							tenantId: tenant.organization.id
						})
					);
					expectOk(await session.deleteAccount(invited.account));

					const again = await session.deleteAccount(invited.account);

					expect(again).toEqual({ ok: true, value: null });
				},
				'partner',
				[DELETE_SCOPE],
				'deleter'
			);
		});

		it('refuses every call once the session ended', async () => {
			await withSession(async (session, tenant) => {
				// A session opens at its first call: the one that ends is open.
				expectOk(await session.readOrganization());
				session.end();

				const refused = await session.findApplication(tenant.bridgeAppId);

				expect(refused).toMatchObject({ ok: false, failure: 'SIGN_IN_REQUIRED' });
			});
		});
	});
}
