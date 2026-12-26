import { z } from 'zod';

import type { ConfidentialClient } from '../../config.js';
import type { Logger } from '../../infra/logger.js';
import { makeUrlUnder } from '../../infra/url.js';
import {
	fetchGraph,
	fetchGraphItems,
	fetchTokenAnswer,
	type GraphRequest,
	type MicrosoftDeps
} from '../../product/graph/client.js';
import {
	toAdapterFailure,
	toInvitationFailure,
	toTokenFailure,
	type InvitationSetting
} from '../../product/graph/protocol.js';
import type { AdapterFailure, AdapterResult } from '../../product/port.js';
import type { ConnectionRole } from '../schema.js';
import { accessTokenSchema, organizationSchema } from './microsoft.js';
import { ASSIGNMENT_RETRY, NEW_OBJECT_RETRY, retryWhileNotSeen, type RetryPlan } from './retry.js';
import type { TenantOrganization } from './tenants.js';

// What a tenant setup asks of Microsoft in its tenant admin's session (ADR 0013): the sign-in of the
// onboarding app, which the tenant admin accepts for their own account alone, and the calls that
// the setup's steps make with the token it gives. The token stays inside the session, which the
// platform ends once the steps are done: it is never stored, and never asked to be refreshed.

// Microsoft Graph's own app, whose enterprise application a grant of Graph's permissions names as
// its resource (Create oAuth2PermissionGrant, updated 2025-07-23, read 2026-12-24).
const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';

// The delegated permissions that every session asks for, the one that a tenant's first session adds,
// to grant the LINAGORA app its permissions (docs/decisions.md, 2026-12-24), and the one that a partner
// tenant's session adds, to invite its guest accounts. A connection URL's session is a tenant's first,
// so it asks for the first two, and the third where the tenant is a partner tenant: a home tenant's
// session invites nobody, and is not asked for the right to. The onboarding app's registration declares
// these and `User.DeleteRestore.All`, which a session asks for apart. No `offline_access`: Microsoft
// then gives no refresh token, "Only provided if offline_access scope was requested" (Microsoft
// identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05, read 2026-12-24).
export const SESSION_SCOPES = [
	'User.Read',
	'User.ReadBasic.All',
	'Application.Read.All',
	'Application.ReadWrite.All',
	'AppRoleAssignment.ReadWrite.All'
] as const;
export const GRANT_SCOPE = 'DelegatedPermissionGrant.ReadWrite.All' as const;
// "User.Invite.All" is the least privileged delegated permission for Create invitation (updated
// 2025-07-30, read 2026-12-25).
export const INVITE_SCOPE = 'User.Invite.All' as const;
// "User.DeleteRestore.All" deletes a guest account, though Microsoft's page for Delete a user names
// "User.ReadWrite.All" alone (updated 2025-07-23, read 2026-12-25): the run of 2026-12-23 deleted one with it
// alone (docs/test-report.md). A session asks for it only where its tenant admin ticked the deletion of the
// guest accounts of the people who left.
export const DELETE_SCOPE = 'User.DeleteRestore.All' as const;
export type OnboardingScope =
	(typeof SESSION_SCOPES)[number] | typeof GRANT_SCOPE | typeof INVITE_SCOPE | typeof DELETE_SCOPE;

export function isOnboardingScope(word: string): word is OnboardingScope {
	return (
		[...SESSION_SCOPES, GRANT_SCOPE, INVITE_SCOPE, DELETE_SCOPE] as readonly string[]
	).includes(word);
}

// The permissions that a session asks for in a tenant of this role, in the order the page lists them.
export function listSessionScopes(role: ConnectionRole): readonly OnboardingScope[] {
	return role === 'partner'
		? [...SESSION_SCOPES, GRANT_SCOPE, INVITE_SCOPE]
		: [...SESSION_SCOPES, GRANT_SCOPE];
}

// What an update session's changes need: the grant of the LINAGORA app's permissions where the tenant's
// earlier session did not make it, or where the tenant admin ticked an optional permission to add to it, an
// invitation where a partner tenant has a person waiting, whose account the session finds only once it is
// signed in, and the deletion of the guest accounts of the people who left where the tenant admin ticked it.
export interface UpdateNeeds {
	readonly role: ConnectionRole;
	readonly needsGrant: boolean;
	readonly hasPeopleWaiting: boolean;
	readonly deletesGuests: boolean;
	readonly givesConsents: boolean;
}

// The permissions that an update session asks for, in the order the page lists them: the ones every
// session needs, and no more than its changes need.
export function listUpdateScopes({
	role,
	needsGrant,
	hasPeopleWaiting,
	deletesGuests,
	givesConsents
}: UpdateNeeds): readonly OnboardingScope[] {
	return [
		...SESSION_SCOPES,
		...(needsGrant || givesConsents ? [GRANT_SCOPE] : []),
		...(role === 'partner' && hasPeopleWaiting ? [INVITE_SCOPE] : []),
		...(role === 'partner' && deletesGuests ? [DELETE_SCOPE] : [])
	];
}

// An app in the tenant, its enterprise application: Graph's service principal, by its object id and
// the app's client id.
export interface EnterpriseApplication {
	readonly id: string;
	readonly appId: string;
	// Whether Microsoft lets only the accounts assigned to the app sign in to it.
	readonly assignmentRequired: boolean;
}

// An account of the tenant, by its object id.
export interface Account {
	readonly id: string;
}

// An assignment of an account to an application, by its own id, which the removal names, and the object id
// of the account it gives access to. An account may hold more than one.
export interface HeldAssignment {
	readonly id: string;
	readonly accountId: string;
}

// A guest account to invite: at this address, under this name where the directory gave one, in the
// tenant that the session reads.
export interface GuestInvitation {
	readonly address: string;
	readonly displayName: string | null;
	readonly tenantId: string;
}

// The account that an invitation answered with, and whether the invitation made it: its `status` is
// "PendingAcceptance" for a guest account that it created, which the person has not redeemed yet, and
// another of "Completed", "InProgress" and "Error" (invitation resource type, updated 2025-12-03, read
// 2026-12-25) otherwise. No page says what Graph answers for an address that a guest account of the
// tenant already carries, where the lookups by `mail` and user principal name did not find it
// (`otherMails`, `proxyAddresses`, a `mail` changed since), so that only a "PendingAcceptance" counts as
// an account that the session made: this narrows the case, and a run settles it.
export interface InvitedGuest {
	readonly account: Account;
	readonly isNew: boolean;
}

// The guest account that Microsoft answered, or why it refused: its failure, and the setting of the
// tenant that the refusal points to where it can be told.
export type InvitationResult =
	| { readonly ok: true; readonly value: InvitedGuest }
	| {
			readonly ok: false;
			readonly failure: AdapterFailure;
			readonly setting: InvitationSetting | null;
	  };

// A tenant admin's session, once they signed in to the onboarding app. Each call acts as them, with
// the rights their roles give them in their tenant, and fails as Microsoft refuses it.
export interface TenantSetupSession {
	// The tenant's organization, as today's sign-in reads it, with the session's token.
	readOrganization(): Promise<AdapterResult<TenantOrganization>>;
	// The enterprise application of an app in the tenant, or null where the tenant holds none.
	findApplication(appId: string): Promise<AdapterResult<EnterpriseApplication | null>>;
	// Adds the app to the tenant, as an enterprise application that the Entra admin center lists.
	addApplication(appId: string): Promise<AdapterResult<EnterpriseApplication>>;
	// Gives the application these permissions of Microsoft Graph for every account of the tenant: it
	// makes the grant, or adds to the one it finds the permissions that one lacks, and removes none. It
	// tells the permissions that the grant holds once the write is made: those of Microsoft's answer to the
	// creation of a grant, or what it sent where the answer gives none; after the update of one, which
	// replaces the whole `scope` and answers `204` with nothing, those it read just before plus those it
	// added; and those it read where it had nothing to add. It reads no grant again after a write, since the
	// directory is eventually consistent and a read right after may meet a replica that is behind.
	grantToAllAccounts(
		application: EnterpriseApplication,
		scopes: readonly string[]
	): Promise<AdapterResult<readonly string[]>>;
	// The permissions that the grant of the application for every account of the tenant holds, none where
	// the tenant holds no such grant. The run of 2026-12-23 read it with a token that held neither
	// Directory.Read.All nor DelegatedPermissionGrant.ReadWrite.All, the permissions that Microsoft's page
	// names (docs/decisions.md, 2026-12-25), so that a refusal is one to expect and to say.
	readGrantedScopes(application: EnterpriseApplication): Promise<AdapterResult<readonly string[]>>;
	removeApplication(application: EnterpriseApplication): Promise<AdapterResult<null>>;
	// The accounts of the tenant that carry the address, as their mail or as their user principal
	// name: none, one, or several.
	findAccounts(address: string): Promise<AdapterResult<readonly Account[]>>;
	// The assignments of the application, in every page.
	listAssignments(
		application: EnterpriseApplication
	): Promise<AdapterResult<readonly HeldAssignment[]>>;
	// Invites a guest account, without Microsoft's invitation message, and gives the account it made:
	// the person accepts the invitation at their first sign-in to the LINAGORA app, whose sign-in URL
	// stands in for the invitation's redemption URL (docs/research/2026-12-23-tenant-setup-run.md, Q1).
	inviteGuest(invitation: GuestInvitation): Promise<InvitationResult>;
	// Assigns the account to the application, with the default access. Graph may not see an account
	// that the session has just invited for a few seconds, and the call waits for it.
	assignAccount(application: EnterpriseApplication, account: Account): Promise<AdapterResult<null>>;
	// Removes an assignment that the listing gave. An assignment that is gone already is done: its tenant admin
	// removed it by hand, or the call is made again after an answer was lost.
	removeAssignment(
		application: EnterpriseApplication,
		assignment: HeldAssignment
	): Promise<AdapterResult<null>>;
	// Deletes the account from the tenant. Microsoft keeps a deleted account for 30 days, where its tenant
	// admin may restore it, and Teams shows its name as "Unknown User" in its past chats for good. An account
	// that is gone is done: its tenant admin deleted it by hand, or the call is made again after an answer
	// was lost.
	deleteAccount(account: Account): Promise<AdapterResult<null>>;
	// Has Microsoft let only the accounts assigned to the application sign in to it.
	requireAssignment(application: EnterpriseApplication): Promise<AdapterResult<null>>;
	// Drops the token: no call goes after it.
	end(): void;
}

export interface TenantSetupSignIn {
	readonly state: string;
	readonly codeChallenge: string;
	// The permissions that the session needs and no other: a connection's, by the tenant's role
	// (`listSessionScopes`), or an update's, by its changes (`listUpdateScopes`).
	readonly scopes: readonly OnboardingScope[];
}

export interface TenantSetupCodeRedemption {
	readonly code: string;
	readonly codeVerifier: string;
	// The ones that the sign-in asked for.
	readonly scopes: readonly OnboardingScope[];
}

export interface TenantSetupMicrosoft {
	// The onboarding app's sign-in page, where the tenant is not known yet: its consent page lists the
	// permissions, and the tenant admin accepts them for their own account alone.
	makeSignInUrl(request: TenantSetupSignIn): string;
	openSession(request: TenantSetupCodeRedemption): Promise<AdapterResult<TenantSetupSession>>;
}

export interface TenantSetupDeps {
	// The onboarding app's registration, with its certificate.
	readonly client: ConfidentialClient;
	readonly authorityUrl: string;
	readonly graphUrl: string;
	// The callback of the sign-in, a redirect URI of the onboarding app.
	readonly redirectUri: string;
	readonly logger: Logger;
	// How a grant about an enterprise application that the session has just made waits for Graph to
	// see it: every two seconds for twenty, unless a test makes it faster.
	readonly retry?: RetryPlan;
	// The same for the assignments, which nobody waits on: every two seconds for a minute.
	readonly assignmentRetry?: RetryPlan;
}

// The sign-in is at `organizations`, which "can be used to control who can sign into the
// application", work and school accounts, and which a request for a code and its redemption name
// alike (Microsoft identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05,
// read 2026-12-24).
const ANY_ORGANIZATION = 'organizations';

const applicationSchema = z
	.object({
		id: z.string().min(1),
		appId: z.string().min(1),
		appRoleAssignmentRequired: z.boolean().optional()
	})
	.transform(({ id, appId, appRoleAssignmentRequired }): EnterpriseApplication => ({
		id,
		appId,
		assignmentRequired: appRoleAssignmentRequired ?? false
	}));
const applicationsSchema = z.object({ value: z.array(applicationSchema) });
const accountSchema = z.object({ id: z.string().min(1) });
const assignmentSchema = z
	.object({ id: z.string().min(1), principalId: z.string().min(1) })
	.transform(({ id, principalId }): HeldAssignment => ({ id, accountId: principalId }));
const invitationSchema = z.object({ status: z.string().optional(), invitedUser: accountSchema });

// The access that an assignment gives where the app defines no role of its own: "the default access
// role" (Grant an appRoleAssignment for a service principal, updated 2025-07-23, read 2026-12-24),
// as the runs of 2026-12-22 to 24 assigned accounts with it.
const DEFAULT_ACCESS_ROLE = '00000000-0000-0000-0000-000000000000';
// The tag that has the Entra admin center list an enterprise application: "if you intend for this
// service principal to show up in the All Applications list in the admin portal, you need to set this
// value" (New-AzureADServicePrincipal, updated 2025-07-11, read 2026-12-26). As it opens, the list left
// out an app that the Azure CLI had added to the test tenant with its client id alone (2026-12-12 and
// 2026-12-26).
const LISTED_IN_ADMIN_CENTER = 'WindowsAzureActiveDirectoryIntegratedApp';
// Where Microsoft sends a guest after it redeemed an invitation: Graph asks for an address, and the
// invitation's redemption URL is never given out, since the bridge's own sign-in accepts the invitation.
// The runs of 2026-12-22 to 24 sent it to the tenant's page of My Apps.
function makeInviteRedirectUrl(tenantId: string): string {
	return `https://myapps.microsoft.com/?tenantid=${encodeURIComponent(tenantId)}`;
}

const grantSchema = z.object({
	id: z.string().min(1),
	consentType: z.string(),
	resourceId: z.string(),
	scope: z.string().nullish()
});

// The permissions of a grant's `scope`, a space-separated list that Microsoft may start with a space.
function readGrantScopes(scope: string | null | undefined): string[] {
	return (scope ?? '').split(' ').filter((word) => word !== '');
}

export function makeTenantSetupMicrosoft(setup: TenantSetupDeps): TenantSetupMicrosoft {
	const deps: MicrosoftDeps = {
		client: setup.client,
		logger: setup.logger,
		authorityUrl: setup.authorityUrl,
		graphUrl: setup.graphUrl
	};
	return {
		makeSignInUrl: ({ state, codeChallenge, scopes }) => {
			const url = makeUrlUnder(setup.authorityUrl, `${ANY_ORGANIZATION}/oauth2/v2.0/authorize`);
			url.search = new URLSearchParams({
				client_id: setup.client.clientId,
				response_type: 'code',
				redirect_uri: setup.redirectUri,
				response_mode: 'query',
				scope: scopes.join(' '),
				state,
				code_challenge: codeChallenge,
				code_challenge_method: 'S256'
			}).toString();
			return url.toString();
		},
		openSession: async ({ code, codeVerifier, scopes }) => {
			const tokens = await fetchTokenAnswer(
				deps,
				'tenantSetup',
				ANY_ORGANIZATION,
				scopes,
				{
					grant_type: 'authorization_code',
					code,
					redirect_uri: setup.redirectUri,
					code_verifier: codeVerifier
				},
				accessTokenSchema
			);
			if (!tokens.ok) return toTokenFailure(tokens.failure);
			return {
				ok: true,
				value: makeSession(deps, tokens.value.accessToken, {
					grant: setup.retry ?? NEW_OBJECT_RETRY,
					assignment: setup.assignmentRetry ?? ASSIGNMENT_RETRY
				})
			};
		}
	};
}

// How long a session waits for Graph to see what it has just made, for each kind of call.
interface RetryPlans {
	readonly grant: RetryPlan;
	readonly assignment: RetryPlan;
}

function makeSession(
	deps: MicrosoftDeps,
	accessToken: string,
	retries: RetryPlans
): TenantSetupSession {
	// Held in this closure alone, and dropped by `end`.
	let token: string | null = accessToken;
	// The enterprise applications that this session made, and the guest accounts that it invited, which
	// Graph may not see yet.
	const made = new Set<string>();
	const invited = new Set<string>();
	// A call with a plan waits for Graph to see the object it is about.
	const call = async <S extends z.ZodType>(
		request: GraphRequest,
		schema: S,
		plan: RetryPlan | null = null
	): Promise<AdapterResult<z.output<S>>> => {
		if (token === null) return { ok: false, failure: 'SIGN_IN_REQUIRED' };
		const current = token;
		const attempt = (): ReturnType<typeof fetchGraph<S>> =>
			fetchGraph(deps, 'tenantSetup', current, request, schema);
		const answer = plan === null ? await attempt() : await retryWhileNotSeen(plan, attempt);
		return answer.ok ? { ok: true, value: answer.value } : toAdapterFailure(answer.failure);
	};
	// Every item of a collection that Graph gives in pages, the grants of an application among them:
	// the tenant-wide grant may sit past the first page of an application whose accounts consented for
	// themselves.
	const callEach = async <S extends z.ZodType>(
		request: GraphRequest,
		schema: S,
		plan: RetryPlan | null = null
	): Promise<AdapterResult<readonly z.output<S>[]>> => {
		if (token === null) return { ok: false, failure: 'SIGN_IN_REQUIRED' };
		const current = token;
		const attempt = (): ReturnType<typeof fetchGraphItems<S>> =>
			fetchGraphItems(deps, 'tenantSetup', current, request, schema);
		const answer = plan === null ? await attempt() : await retryWhileNotSeen(plan, attempt);
		return answer.ok ? { ok: true, value: answer.value } : toAdapterFailure(answer.failure);
	};
	const findApplication = async (
		appId: string
	): Promise<AdapterResult<EnterpriseApplication | null>> => {
		const found = await call(
			{
				method: 'GET',
				path: '/servicePrincipals',
				query: {
					$filter: `appId eq '${appId}'`,
					$select: 'id,appId,appRoleAssignmentRequired'
				}
			},
			applicationsSchema
		);
		return found.ok ? { ok: true, value: found.value.value[0] ?? null } : found;
	};
	return {
		readOrganization: () =>
			call(
				{
					method: 'GET',
					path: '/organization',
					query: { $select: 'id,displayName,verifiedDomains' }
				},
				organizationSchema
			),
		findApplication,
		addApplication: async (appId) => {
			const added = await call(
				{
					method: 'POST',
					path: '/servicePrincipals',
					body: { appId, tags: [LISTED_IN_ADMIN_CENTER] }
				},
				applicationSchema
			);
			if (added.ok) made.add(added.value.id);
			return added;
		},
		grantToAllAccounts: async (application, wanted) => {
			const graph = await findApplication(GRAPH_APP_ID);
			if (!graph.ok) return graph;
			if (graph.value === null) return { ok: false, failure: 'NOT_FOUND' };
			const plan = made.has(application.id) ? retries.grant : null;
			const grants = await callEach(
				{ method: 'GET', path: `/servicePrincipals/${application.id}/oauth2PermissionGrants` },
				grantSchema,
				plan
			);
			if (!grants.ok) return grants;
			const held = grants.value.find(
				(grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.value?.id
			);
			if (held === undefined) {
				const granted = await call(
					{
						method: 'POST',
						path: '/oauth2PermissionGrants',
						body: {
							clientId: application.id,
							consentType: 'AllPrincipals',
							resourceId: graph.value.id,
							scope: wanted.join(' ')
						}
					},
					z.unknown(),
					plan
				);
				if (!granted.ok) return granted;
				// The creation answers with the grant: what Microsoft says it holds, else what was sent.
				const created = grantSchema.safeParse(granted.value);
				return {
					ok: true,
					value:
						created.success && typeof created.data.scope === 'string'
							? readGrantScopes(created.data.scope)
							: [...wanted]
				};
			}
			const heldScopes = readGrantScopes(held.scope);
			const missing = wanted.filter((scope) => !heldScopes.includes(scope));
			if (missing.length === 0) return { ok: true, value: heldScopes };
			// The update replaces the whole `scope` and answers `204` with nothing, so that what the grant
			// holds once it is accepted is what it was sent: the grant is not read again, which could meet a
			// replica that is behind.
			const widenedScopes = [...heldScopes, ...missing];
			const widened = await call(
				{
					method: 'PATCH',
					path: `/oauth2PermissionGrants/${held.id}`,
					body: { scope: widenedScopes.join(' ') }
				},
				z.unknown(),
				plan
			);
			return widened.ok ? { ok: true, value: widenedScopes } : widened;
		},
		readGrantedScopes: async (application) => {
			const graph = await findApplication(GRAPH_APP_ID);
			if (!graph.ok) return graph;
			if (graph.value === null) return { ok: false, failure: 'NOT_FOUND' };
			const grants = await callEach(
				{ method: 'GET', path: `/servicePrincipals/${application.id}/oauth2PermissionGrants` },
				grantSchema
			);
			if (!grants.ok) return grants;
			const held = grants.value.find(
				(grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.value?.id
			);
			return { ok: true, value: held === undefined ? [] : readGrantScopes(held.scope) };
		},
		removeApplication: async (application) => {
			const removed = await call(
				{ method: 'DELETE', path: `/servicePrincipals/${application.id}` },
				z.unknown()
			);
			return removed.ok ? { ok: true, value: null } : removed;
		},
		findAccounts: async (address) => {
			const quoted = address.replaceAll("'", "''");
			const query = (property: string): GraphRequest => ({
				method: 'GET',
				path: '/users',
				query: { $filter: `${property} eq '${quoted}'`, $select: 'id' }
			});
			const byMail = await callEach(query('mail'), accountSchema);
			if (!byMail.ok) return byMail;
			const byName = await callEach(query('userPrincipalName'), accountSchema);
			if (!byName.ok) return byName;
			const ids = new Set([...byMail.value, ...byName.value].map(({ id }) => id));
			return { ok: true, value: [...ids].map((id) => ({ id })) };
		},
		listAssignments: (application) =>
			callEach(
				{
					method: 'GET',
					path: `/servicePrincipals/${application.id}/appRoleAssignedTo`,
					query: { $select: 'id,principalId' }
				},
				assignmentSchema,
				made.has(application.id) ? retries.assignment : null
			),
		inviteGuest: async ({ address, displayName, tenantId }) => {
			if (token === null) return { ok: false, failure: 'SIGN_IN_REQUIRED', setting: null };
			const answer = await fetchGraph(
				deps,
				'tenantSetup',
				token,
				{
					method: 'POST',
					path: '/invitations',
					body: {
						invitedUserEmailAddress: address,
						...(displayName === null ? {} : { invitedUserDisplayName: displayName }),
						inviteRedirectUrl: makeInviteRedirectUrl(tenantId),
						sendInvitationMessage: false
					}
				},
				invitationSchema
			);
			if (!answer.ok) {
				const { failure, setting } = toInvitationFailure(answer.failure);
				return { ok: false, failure, setting };
			}
			const { invitedUser, status } = answer.value;
			const isNew = status === 'PendingAcceptance';
			if (isNew) invited.add(invitedUser.id);
			return { ok: true, value: { account: { id: invitedUser.id }, isNew } };
		},
		assignAccount: async (application, account) => {
			const assigned = await call(
				{
					method: 'POST',
					path: `/servicePrincipals/${application.id}/appRoleAssignedTo`,
					body: {
						principalId: account.id,
						resourceId: application.id,
						appRoleId: DEFAULT_ACCESS_ROLE
					}
				},
				z.unknown(),
				made.has(application.id) || invited.has(account.id) ? retries.assignment : null
			);
			return assigned.ok ? { ok: true, value: null } : assigned;
		},
		removeAssignment: async (application, assignment) => {
			const removed = await call(
				{
					method: 'DELETE',
					path: `/servicePrincipals/${application.id}/appRoleAssignedTo/${assignment.id}`
				},
				z.unknown()
			);
			return removed.ok || removed.failure === 'NOT_FOUND' ? { ok: true, value: null } : removed;
		},
		deleteAccount: async (account) => {
			const deleted = await call({ method: 'DELETE', path: `/users/${account.id}` }, z.unknown());
			return deleted.ok || deleted.failure === 'NOT_FOUND' ? { ok: true, value: null } : deleted;
		},
		requireAssignment: async (application) => {
			const required = await call(
				{
					method: 'PATCH',
					path: `/servicePrincipals/${application.id}`,
					body: { appRoleAssignmentRequired: true }
				},
				z.unknown(),
				made.has(application.id) ? retries.assignment : null
			);
			return required.ok ? { ok: true, value: null } : required;
		},
		end: () => {
			token = null;
		}
	};
}
