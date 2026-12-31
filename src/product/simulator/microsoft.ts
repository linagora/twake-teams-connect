import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { isValidClientAssertion } from '../client-assertion.js';
import {
	EDIT_SCOPES,
	FILE_SCOPES,
	makeCodeChallenge,
	PHOTO_SCOPES,
	SIGN_IN_SCOPES,
	type Capability,
	type ImageContent,
	type TeamsAdapter,
	type TeamsUserType
} from '../port.js';
import { SimulatedDirectory } from './directory.js';
import { replaceEntries, replaceItems, replaceMembers } from './replace.js';

const CODE_LIFETIME_MS = 5 * 60_000;

// The port's operations that call Microsoft, each of which tests may script faults on.
export const CALLING_OPERATIONS = [
	'connect',
	'refreshAccess',
	'refreshFileAccess',
	'refreshPhotoAccess',
	'refreshEditAccess',
	'createChat',
	'createGroupChat',
	'addMember',
	'removeMember',
	'sendMessage',
	'sendImage',
	'sendFileUrl',
	'sendReply',
	'setReaction',
	'unsetReaction',
	'editMessage',
	'deleteMessage',
	'createSubscription',
	'renewSubscription',
	'deleteSubscription',
	'readMessage',
	'readImage',
	'readFile',
	'findFile',
	'readUserPhoto',
	'readAccountEmail',
	'listMembers',
	'listChatsSince',
	'listMessagesModified',
	'listRecentMessages'
] as const satisfies readonly (keyof TeamsAdapter)[];

export type CallingOperation = (typeof CALLING_OPERATIONS)[number];

// The calls of a tenant setup that a test may have Microsoft refuse once, by the status it answers
// with, as it refuses one for a role or a setting of the tenant.
export const SETUP_CALLS = [
	'findApplication',
	'addApplication',
	'grant',
	'removeApplication',
	'findAccount',
	'listAssignments',
	'invite',
	'assign',
	'unassign',
	'deleteAccount',
	'requireAssignment'
] as const;

export type SetupCall = (typeof SETUP_CALLS)[number];

// What may befall a call on its way to Microsoft: a 429, with the seconds of its Retry-After or
// without one; a 400 Microsoft refuses it with, as it refuses a subscription whose notification
// URL failed its validation; a 401, as Graph answers an access token it does not take, one it
// never issued in the contract run of 2026-12-13, or a 401 with a claims challenge, which Graph
// sends only to an app that declared it can handle one (Claims challenges, updated 2026-12-05, read
// 2026-12-13), which the bridge does not; a 403, as Graph answers a subscription's creation past a
// quota of subscriptions, or one whose words name a licence, as Graph answered the creation of an
// account without a Teams licence whose chats it still listed (run of T11, 2026-12-30); a request
// that never reaches Microsoft; or one whose answer is lost once Microsoft acted on it.
export type ScriptedFault =
	| { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number | null }
	| { readonly kind: 'refused' }
	| { readonly kind: 'unauthorized' }
	| { readonly kind: 'claims_challenge' }
	| { readonly kind: 'forbidden'; readonly namesLicence?: boolean }
	| { readonly kind: 'unsent' }
	| { readonly kind: 'unanswered' };

// The bridge's app registration, as the simulated tenants know it: its secret, or the certificate
// of its certificate credential, and the address under which the simulator plays each tenant's
// token endpoint.
export interface SimulatedApp {
	readonly clientId: string;
	readonly credential: { readonly secret: string } | { readonly certificate: X509Certificate };
	readonly redirectUri: string;
	readonly authorityUrl: string;
}

// LINAGORA's onboarding app, a second multi-tenant app beside the bridge's, which a platform signs a
// tenant admin in with to set their tenant up (ADR 0013): its client id, the certificate of its
// certificate credential, and its name, which the tenants list as its enterprise application's.
export interface SimulatedOnboardingApp {
	readonly clientId: string;
	readonly certificate: X509Certificate;
	readonly displayName: string;
	// Whether a token carries every permission that its account consented to for the app, asked or not,
	// as Entra's do (run of 2026-12-23, docs/research/2026-12-23-tenant-setup-run.md, section 8.2).
	readonly carriesEarlierConsents?: boolean;
}

// How a request to the token endpoint proves the app: its secret, or an assertion its
// certificate's key signed for a tenant's token endpoint.
export type ClientAuthentication =
	| { readonly clientId: string; readonly clientSecret: string }
	| { readonly clientId: string; readonly clientAssertion: string };

export interface SimulatedTenant {
	readonly id: string;
	// Its organization's display name, which its sign-in page shows.
	readonly name: string;
	// The domains its organization lists as verified, the default one first.
	readonly verifiedDomains?: readonly string[];
}

// The Entra roles that an account of a tenant may hold, by the names of Microsoft's page of built-in
// roles. The simulator knows the ones that a tenant setup meets: those that may consent to delegated
// permissions and change the apps of a tenant, those that invite guests, and the Global Administrator,
// who holds every right of them.
export const ENTRA_ROLES = [
	'Global Administrator',
	'Privileged Role Administrator',
	'Cloud Application Administrator',
	'Application Administrator',
	'User Administrator',
	'Privileged Authentication Administrator',
	'Guest Inviter'
] as const;
export type EntraRole = (typeof ENTRA_ROLES)[number];

// The roles that may consent to permissions that are admin-restricted and all delegated, as the
// onboarding app's are: "Privileged Role Administrator, or, for permissions that are all delegated,
// Cloud Application Administrator or Application Administrator" (Grant tenant-wide admin consent to an
// application, read 2026-12-24). The Guest Inviter and the User Administrator alone cannot.
const CONSENT_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'Privileged Role Administrator',
	'Cloud Application Administrator',
	'Application Administrator'
];

export interface SimulatedUser {
	readonly id: string;
	readonly tenantId: string;
	readonly type: TeamsUserType;
	readonly email: string;
	readonly displayName: string;
	// The operations the account's links lack.
	readonly lacks: readonly Capability[];
	// The Entra roles the account holds: the rights that a tenant setup's calls ask of it.
	readonly roles: readonly EntraRole[];
	// Whether a role of the account may consent to delegated permissions that are admin-restricted, as an
	// admin consent asks.
	readonly isAdmin: boolean;
}

// An account's roles, or, for a test that only says it administers its tenant, those of the Cloud
// Application Administrator who opens a session.
export interface NewUser {
	readonly email: string;
	readonly type: TeamsUserType;
	readonly displayName: string;
	readonly lacks: readonly Capability[];
	readonly isAdmin?: boolean;
	readonly roles?: readonly EntraRole[];
}

export type CodeRedemption = ClientAuthentication & {
	readonly code: string;
	readonly codeVerifier: string;
	readonly redirectUri: string;
};

export type TokenRefresh = ClientAuthentication & {
	readonly refreshToken: string;
	readonly scopes: readonly string[];
};

export type SignInOutcome =
	| { readonly ok: true; readonly redirectTo: string }
	| { readonly ok: false; readonly problem: string };

// consent_required: the refresh asked for a permission the tenant admin did not consent to.
export type TokenError =
	'invalid_client' | 'invalid_grant' | 'consent_required' | 'temporarily_unavailable';

// The scopes the tokens were asked for, which the token endpoint says in its answer.
export type RedemptionOutcome =
	| {
			readonly ok: true;
			readonly accessToken: string;
			readonly refreshToken: string;
			readonly scopes: readonly string[];
	  }
	| { readonly ok: false; readonly error: TokenError };

export interface IssuedCode {
	readonly user: SimulatedUser;
	readonly clientId: string;
	readonly redirectUri: string;
	readonly codeChallenge: string;
	readonly scopes: readonly string[];
	readonly expiresAt: number;
}

// What a tenant admin's answer to the admin consent page does: it sends the browser back to the
// app, or the page says what is wrong.
export type ConsentDecision = 'accept' | 'decline';

export type ConsentOutcome =
	| { readonly ok: true; readonly redirectTo: string }
	| { readonly ok: false; readonly problem: string };

// The tenant of an admin consent that no tenant is named in: "Can be provided in GUID or friendly
// name format OR generically referenced with `organizations`", and not `common`, since "personal
// accounts cannot provide admin consent except in the context of a tenant" (Microsoft identity
// platform admin consent protocols, updated 2026-12-05, read 2026-12-20).
const ANY_ORGANIZATION = 'organizations';

// The bridge's app, as its tenants list its enterprise application.
const APP_DISPLAY_NAME = 'Twake Teams Connect';

// How long a guest account that was just invited is unseen by the assignments of an app: the runs of
// 2026-12-22 to 24 saw an assignment refused 1.2 s and 0.7 s after an invitation, and accepted 6 to 7 s
// after it.
const GUEST_VISIBLE_AFTER_MS = 1_000;

// The errors with which the onboarding app's page sends the browser back to the app's redirect URI without
// the consent, as the run of 2026-12-26 saw them. The Cancel button of the permissions that it lists
// answers the first. An account that may not consent sees no permission but "Need admin approval", whose
// link "Return to the application without granting consent" answers the second.
const CONSENT_DECLINED = {
	error: 'consent_required',
	error_description: 'AADSTS65004: User declined to consent to access the app.'
} as const;
const APPROVAL_NOT_GIVEN = { error: 'access_denied', error_subcode: 'cancel' } as const;

// The scopes that need no resource: OpenID Connect's and the refresh token's.
const OPEN_ID_SCOPES: ReadonlySet<string> = new Set([
	'openid',
	'profile',
	'email',
	'offline_access'
]);

// The permissions of Graph an admin consent asks: static, `https://graph.microsoft.com/.default`,
// or dynamic, one by one.
const GRAPH_SCOPE_PREFIX = 'https://graph.microsoft.com/';

// What Graph says of a tenant's organization to an account that signed in there with User.Read: its
// id, display name and verified domains, "and nothing else" (List organizations, updated
// 2026-05-14, read 2026-12-20: "All other properties return with null values").
export interface SimulatedOrganization {
	readonly id: string;
	readonly displayName: string;
	readonly verifiedDomains: readonly {
		readonly capabilities: string;
		readonly isDefault: boolean;
		readonly isInitial: boolean;
		readonly name: string;
		readonly type: string;
	}[];
}

// What Microsoft's identity side holds, which outlasts the bridge's process when the simulator
// keeps a state file. The tenants and the app registration come from the configuration.
export interface MicrosoftState {
	readonly users: readonly SimulatedUser[];
	readonly codes: ReadonlyMap<string, IssuedCode>;
	readonly accessTokens: ReadonlyMap<string, SimulatedUser>;
	readonly refreshTokens: ReadonlyMap<string, SimulatedUser>;
	readonly retiredRefreshTokens: ReadonlySet<string>;
	readonly deletedUserIds: ReadonlySet<string>;
	readonly pendingInvitationUserIds: ReadonlySet<string>;
	readonly fileConsents: ReadonlySet<string>;
	readonly fileAccessTokens: ReadonlySet<string>;
	readonly photoConsents: ReadonlySet<string>;
	readonly photoAccessTokens: ReadonlySet<string>;
	readonly editConsents: ReadonlySet<string>;
	readonly editAccessTokens: ReadonlySet<string>;
	readonly photos: ReadonlyMap<string, ImageContent>;
}

// Microsoft's identity side as the simulator plays it, in memory: tenants with their members and
// guest accounts and the users' profile photos, the sign-in page's decisions, the token endpoint,
// and the account each access token reads.
export class SimulatedMicrosoft {
	readonly #app: SimulatedApp;
	readonly #tenants: Map<string, SimulatedTenant>;
	// The redirect URIs the app registration lists, its sign-in's first.
	readonly #redirectUris: Set<string>;
	// The tenants whose tenant admin consented to the app's registered permissions.
	readonly #consentedTenants = new Set<string>();
	readonly #users: SimulatedUser[] = [];
	readonly #codes = new Map<string, IssuedCode>();
	readonly #accessTokens = new Map<string, SimulatedUser>();
	readonly #refreshTokens = new Map<string, SimulatedUser>();
	// The refresh tokens it issued that no longer serve: used once, or revoked.
	readonly #retiredRefreshTokens = new Set<string>();
	readonly #deletedUserIds = new Set<string>();
	// The accounts whose Teams licence their tenant admin took away, left out of the state a file keeps.
	readonly #unlicensedUserIds = new Set<string>();
	readonly #faults = new Map<CallingOperation, ScriptedFault[]>();
	// The statuses that refuse the next calls of each kind, in order: none for a call that goes through.
	readonly #setupFaults = new Map<SetupCall, (number | null)[]>();
	// When each guest account was invited, by its id, and for how long Graph's assignments do not see
	// it yet.
	readonly #invitedAt = new Map<string, number>();
	// The guest accounts whose invitation is pending: their person has not signed in yet, which
	// accepts it.
	readonly #pendingInvitations = new Set<string>();
	#guestVisibleAfterMs = GUEST_VISIBLE_AFTER_MS;
	// The addresses that an account carries besides its `mail` and its user principal name, which the
	// lookups by those do not find: `otherMails`, `proxyAddresses`, a `mail` changed since.
	readonly #aliases = new Map<string, string[]>();
	readonly #heldSetupCalls = new Map<
		SetupCall,
		{ readonly hold: PromiseWithResolvers<void>; passes: number }
	>();
	// The holds that a call is waiting at.
	readonly #waitingSetupCalls = new Set<PromiseWithResolvers<void>>();
	// The tenants whose tenant admin consented to FILE_SCOPES, which no sign-in asks for.
	readonly #fileConsents = new Set<string>();
	// The access tokens that read files.
	readonly #fileAccessTokens = new Set<string>();
	// The tenants whose tenant admin consented to PHOTO_SCOPES, which no sign-in asks for either.
	readonly #photoConsents = new Set<string>();
	// The access tokens that read profile photos.
	readonly #photoAccessTokens = new Set<string>();
	// The tenants whose tenant admin consented to EDIT_SCOPES, which no sign-in asks for either.
	readonly #editConsents = new Set<string>();
	// The access tokens that edit and delete their account's messages.
	readonly #editAccessTokens = new Set<string>();
	// The users' profile photos, by user id.
	readonly #photos = new Map<string, ImageContent>();
	#healthy = true;
	#delayMs = 0;
	// Whether the token endpoint rejects the app's own credentials, as when its secret expired.
	#isClientRejected = false;
	// The certificate the tenants know for an app that authenticates with one, which a test may
	// replace, as a tenant admin who replaced the app's certificate would.
	#knownCertificate: X509Certificate | null;
	// What each tenant holds of the apps that act in it: their enterprise applications and grants.
	readonly directory = new SimulatedDirectory();
	// LINAGORA's onboarding app once its registration is known, and the permissions that each access
	// token issued to it carries. They stay out of the state a file keeps, as the directory does.
	#onboarding: SimulatedOnboardingApp | null = null;
	readonly #onboardingTokens = new Map<string, readonly string[]>();
	// The tenants that joined after the simulator started, as a platform's tests add them: the
	// bridge's sign-in waits for their tenant admin's consent to the app, where the tenants of the
	// configuration, which the bridge's tests link in, need none.
	readonly #tenantsAwaitingConsent = new Set<string>();

	constructor(app: SimulatedApp, tenants: readonly SimulatedTenant[]) {
		this.#app = app;
		this.#knownCertificate = 'certificate' in app.credential ? app.credential.certificate : null;
		this.#tenants = new Map(tenants.map((tenant) => [tenant.id, tenant]));
		this.#redirectUris = new Set([app.redirectUri]);
		this.directory.registerApp(app.clientId, APP_DISPLAY_NAME);
	}

	// A tenant joins those the simulator plays, as one Microsoft already ran does for the app. False
	// when it plays a tenant of that id.
	addTenant(tenant: SimulatedTenant): boolean {
		if (this.#tenants.has(tenant.id)) return false;
		this.#tenants.set(tenant.id, tenant);
		this.#tenantsAwaitingConsent.add(tenant.id);
		return true;
	}

	// The app registration lists another redirect URI, as its platform's script adds one.
	registerRedirectUri(redirectUri: string): void {
		this.#redirectUris.add(redirectUri);
	}

	// LINAGORA registers its onboarding app, whose sign-in the platform's callback answers: it lists the
	// redirect URIs of the app registration, the platform's script adding them to both.
	registerOnboardingApp(onboarding: SimulatedOnboardingApp): void {
		this.#onboarding = onboarding;
		this.directory.registerApp(onboarding.clientId, onboarding.displayName);
	}

	isOnboardingApp(clientId: string): boolean {
		return this.#onboarding !== null && this.#onboarding.clientId === clientId;
	}

	// Whether the tenant lets every account use the bridge's app: its tenant admin consented on the
	// app's own page, or a session granted the app its six permissions for every account.
	hasConsented(tenantId: string): boolean {
		return (
			this.#consentedTenants.has(tenantId) ||
			this.directory.hasAllAccountsGrant(tenantId, this.#app.clientId, SIGN_IN_SCOPES)
		);
	}

	get isHealthy(): boolean {
		return this.#healthy;
	}

	setHealthy(healthy: boolean): void {
		this.#healthy = healthy;
	}

	setClientRejected(isRejected: boolean): void {
		this.#isClientRejected = isRejected;
	}

	// Tells whether the text was a certificate the tenants now know.
	setClientCertificate(certificatePem: string): boolean {
		try {
			this.#knownCertificate = new X509Certificate(certificatePem);
			return true;
		} catch {
			return false;
		}
	}

	// How long the token endpoint and Graph take to answer, as a slow Microsoft would.
	setDelay(delayMs: number): void {
		this.#delayMs = delayMs;
	}

	async waitToAnswer(): Promise<void> {
		if (this.#delayMs > 0) await sleep(this.#delayMs);
	}

	// Each fault befalls one call of the operation, after those scripted before it.
	scriptFaults(operation: CallingOperation, faults: readonly ScriptedFault[]): void {
		this.#faults.set(operation, [...(this.#faults.get(operation) ?? []), ...faults]);
	}

	// The fault that befalls this call of the operation, if one is left.
	takeFault(operation: CallingOperation): ScriptedFault | null {
		return this.#faults.get(operation)?.shift() ?? null;
	}

	// No call meets a fault any more, so that one a test left behind befalls no later test.
	clearFaults(): void {
		this.#faults.clear();
		this.#setupFaults.clear();
	}

	// The next call of a tenant setup waits, unanswered, until `releaseSetupCalls`, as a call that
	// Microsoft takes long over does: a test sees the setup stand at that step, and may stop the
	// platform there. The calls after it are answered. The call that waits is the one after the given
	// number of calls that go through, none by default, which a stop between two deletions needs.
	holdSetupCall(call: SetupCall, passes = 0): void {
		if (!this.#heldSetupCalls.has(call)) {
			this.#heldSetupCalls.set(call, { hold: Promise.withResolvers<void>(), passes });
		}
	}

	async waitIfSetupCallHeld(call: SetupCall): Promise<void> {
		const held = this.#heldSetupCalls.get(call);
		if (held === undefined) return;
		if (held.passes > 0) {
			held.passes -= 1;
			return;
		}
		this.#heldSetupCalls.delete(call);
		this.#waitingSetupCalls.add(held.hold);
		await held.hold.promise;
	}

	releaseSetupCalls(): void {
		for (const { hold } of this.#heldSetupCalls.values()) hold.resolve();
		for (const hold of this.#waitingSetupCalls) hold.resolve();
		this.#heldSetupCalls.clear();
		this.#waitingSetupCalls.clear();
	}

	// The next call of the tenant setup's kind is refused with this status, after those scripted
	// before it, and after the number of calls that go through first, which a refusal that comes halfway
	// needs.
	scriptSetupFault(call: SetupCall, status: number, passes = 0): void {
		this.#setupFaults.set(call, [
			...(this.#setupFaults.get(call) ?? []),
			...Array.from({ length: passes }, () => null),
			status
		]);
	}

	// The status that refuses this call of the tenant setup, if one is left.
	takeSetupFault(call: SetupCall): number | null {
		return this.#setupFaults.get(call)?.shift() ?? null;
	}

	findTenant(tenantId: string): SimulatedTenant | null {
		return this.#tenants.get(tenantId) ?? null;
	}

	// The tenant admin consents to the bridge reading files, or takes the consent back.
	setFileConsent(tenantId: string, isGranted: boolean): boolean {
		if (!this.#tenants.has(tenantId)) return false;
		if (isGranted) this.#fileConsents.add(tenantId);
		else this.#fileConsents.delete(tenantId);
		return true;
	}

	// The tenant admin consents to the bridge reading profile photos, or takes the consent back.
	setPhotoConsent(tenantId: string, isGranted: boolean): boolean {
		if (!this.#tenants.has(tenantId)) return false;
		if (isGranted) this.#photoConsents.add(tenantId);
		else this.#photoConsents.delete(tenantId);
		return true;
	}

	// The tenant admin consents to the bridge editing and deleting its accounts' messages, or takes
	// the consent back.
	setEditConsent(tenantId: string, isGranted: boolean): boolean {
		if (!this.#tenants.has(tenantId)) return false;
		if (isGranted) this.#editConsents.add(tenantId);
		else this.#editConsents.delete(tenantId);
		return true;
	}

	// A user is given a profile photo, in place of the one they had.
	setPhoto(userId: string, photo: ImageContent): boolean {
		if (this.findUserById(userId) === null) return false;
		this.#photos.set(userId, { bytes: photo.bytes, contentType: photo.contentType });
		return true;
	}

	// A user removes their profile photo.
	removePhoto(userId: string): boolean {
		if (this.findUserById(userId) === null) return false;
		this.#photos.delete(userId);
		return true;
	}

	findPhoto(userId: string): ImageContent | null {
		return this.#photos.get(userId) ?? null;
	}

	addUser(tenantId: string, user: NewUser): SimulatedUser | null {
		if (!this.#tenants.has(tenantId)) return null;
		const { isAdmin, roles: given, ...rest } = user;
		const roles = given ?? (isAdmin === true ? ['Cloud Application Administrator' as const] : []);
		const added = {
			id: randomUUID(),
			tenantId,
			...rest,
			roles,
			isAdmin: roles.some((role) => CONSENT_ROLES.includes(role))
		};
		this.#users.push(added);
		return added;
	}

	// A tenant admin gives an account other roles, or takes them away. A token that the account already
	// holds keeps the roles it was issued with, as Microsoft's tokens do: the next sign-in has the new ones.
	setRoles(userId: string, roles: readonly EntraRole[]): boolean {
		const index = this.#users.findIndex(({ id }) => id === userId);
		const user = this.#users[index];
		if (user === undefined) return false;
		this.#users[index] = {
			...user,
			roles,
			isAdmin: roles.some((role) => CONSENT_ROLES.includes(role))
		};
		return true;
	}

	// Invites a guest account into the tenant, which carries the address, and is pending until the
	// person signs in. Graph's assignments do not see it at once.
	inviteGuest(
		tenantId: string,
		guest: { readonly address: string; readonly displayName: string | null }
	): SimulatedUser | null {
		const added = this.addUser(tenantId, {
			email: guest.address,
			type: 'Guest',
			displayName: guest.displayName ?? guest.address,
			lacks: []
		});
		if (added !== null) {
			this.#invitedAt.set(added.id, Date.now());
			this.markInvitationPending(added.id);
		}
		return added;
	}

	// The guest account's invitation is pending, as one a tenant admin made by hand, in the Entra admin
	// center, leaves it, with none of the lag that Graph's assignments meet after an invitation made
	// through Graph. False for a member, whom nobody invites, and for an account the simulator does not
	// play.
	markInvitationPending(userId: string): boolean {
		const user = this.findUserById(userId);
		if (user === null || user.type !== 'Guest') return false;
		this.#pendingInvitations.add(userId);
		return true;
	}

	// What Graph's `externalUserState` says of a guest account: `PendingAcceptance` until its person
	// signs in at the bridge's app, then `Accepted`, as the runs of 2026-12-22 to 24 saw it
	// (docs/research/2026-12-23-tenant-setup-run.md, sections 8.1, Q1, and 11.1, Q15); null for a member,
	// whom nobody invited.
	findExternalUserState(userId: string): 'PendingAcceptance' | 'Accepted' | null {
		const user = this.findUserById(userId);
		if (user === null || user.type !== 'Guest') return null;
		return this.#pendingInvitations.has(userId) ? 'PendingAcceptance' : 'Accepted';
	}

	// An account carries one more address, which the lookups by `mail` and user principal name do not see.
	addAlias(userId: string, address: string): boolean {
		if (this.findUserById(userId) === null) return false;
		this.#aliases.set(userId, [...(this.#aliases.get(userId) ?? []), address.toLowerCase()]);
		return true;
	}

	findUserByAlias(tenantId: string, address: string): SimulatedUser | null {
		return (
			this.#users.find(
				(user) =>
					user.tenantId === tenantId &&
					(this.#aliases.get(user.id) ?? []).includes(address.toLowerCase()) &&
					!this.#deletedUserIds.has(user.id)
			) ?? null
		);
	}

	// Whether the assignments of an app see the account: Graph refused with 400 the assignment of a
	// guest account invited less than a second before, and accepted it 6 to 7 s after the invitation
	// (runs of 2026-12-22 to 24, docs/research/2026-12-23-tenant-setup-run.md, section 8.2).
	isSeenByAssignments(userId: string): boolean {
		const invitedAt = this.#invitedAt.get(userId);
		return invitedAt === undefined || Date.now() - invitedAt >= this.#guestVisibleAfterMs;
	}

	// How long after its invitation a guest account is seen by the assignments, which a test makes
	// longer than the wait of a session, or none.
	setGuestVisibleAfter(milliseconds: number): void {
		this.#guestVisibleAfterMs = milliseconds;
	}

	// The accounts of the tenant, the deleted ones among them, for a test to read what became of them.
	listUsers(tenantId: string): readonly SimulatedUser[] {
		return this.#users.filter((user) => user.tenantId === tenantId);
	}

	findUser(tenantId: string, userId: string): SimulatedUser | null {
		return this.#users.find((user) => user.tenantId === tenantId && user.id === userId) ?? null;
	}

	// A user's id is unique across tenants, as an Entra object id is.
	findUserById(userId: string): SimulatedUser | null {
		return this.#users.find((user) => user.id === userId) ?? null;
	}

	// The accounts of the tenant that carry the address, a guest's among them, since Graph's `mail`
	// holds a guest's address too, and a member's user principal name alone is their address: a
	// guest's holds #EXT#. A deleted account is no more among them.
	findAccountsByAddress(
		tenantId: string,
		address: string,
		property: 'mail' | 'userPrincipalName'
	): readonly SimulatedUser[] {
		return this.#users.filter(
			(user) =>
				user.tenantId === tenantId &&
				(property === 'mail' || user.type === 'Member') &&
				user.email.toLowerCase() === address.toLowerCase() &&
				!this.#deletedUserIds.has(user.id)
		);
	}

	// A member's user principal name is their address here; a B2B guest's holds #EXT# (User
	// properties, updated 2026-12-01, read 2026-12-06), so no address names one.
	findUserByPrincipalName(tenantId: string, name: string): SimulatedUser | null {
		return (
			this.#users.find(
				(user) =>
					user.tenantId === tenantId &&
					user.type === 'Member' &&
					user.email.toLowerCase() === name.toLowerCase()
			) ?? null
		);
	}

	// What is wrong with an authorization request the sign-in page receives, or null. The bridge's
	// sign-in asks for all of its scopes, in a tenant whose tenant admin consented to the app, or lets
	// no account in, since an end user cannot consent to Chat.Read, one of its six (Manage app consent policies, updated
	// 2026-12-07, read 2026-12-24). Any other redirect URI of the app, as a platform's tenant
	// connection, asks to read the profile alone. The onboarding app's session asks for what it needs
	// of the permissions it declares, at `organizations` since it does not know the tenant yet: "The
	// {tenant} value in the path of the request can be used to control who can sign into the
	// application. Valid values are common, organizations, consumers, and tenant identifiers"
	// (Microsoft identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05, read
	// 2026-12-24).
	findRequestProblem(tenantId: string, request: URLSearchParams): string | null {
		const redirectUri = request.get('redirect_uri') ?? '';
		const clientId = request.get('client_id');
		const isOnboarding = this.isOnboardingApp(clientId ?? '');
		if (!(isOnboarding && tenantId === ANY_ORGANIZATION) && !this.#tenants.has(tenantId)) {
			return 'unknown tenant';
		}
		if (clientId !== this.#app.clientId && !isOnboarding) return 'unknown client';
		if (!this.#redirectUris.has(redirectUri)) return 'unregistered redirect URI';
		if (request.get('response_type') !== 'code') return 'unsupported response type';
		if (request.get('code_challenge_method') !== 'S256') return 'no S256 code challenge';
		if ((request.get('code_challenge') ?? '') === '') return 'no code challenge';
		if ((request.get('state') ?? '') === '') return 'no state';
		const scopes = new Set((request.get('scope') ?? '').split(' ').filter((scope) => scope !== ''));
		if (isOnboarding) return scopes.size === 0 ? 'no scope' : null;
		const isBridgeSignIn = redirectUri === this.#app.redirectUri;
		const required = isBridgeSignIn ? SIGN_IN_SCOPES : ['User.Read'];
		if (required.some((scope) => !scopes.has(scope))) return 'missing scopes';
		if (
			isBridgeSignIn &&
			this.#tenantsAwaitingConsent.has(tenantId) &&
			!this.hasConsented(tenantId)
		) {
			return 'needs admin approval';
		}
		return null;
	}

	// What is wrong with the request an admin consent page receives, or null. The app asks for the
	// permissions its registration lists, or for some of Graph's by name.
	findConsentProblem(tenantId: string, request: URLSearchParams): string | null {
		if (tenantId !== ANY_ORGANIZATION && !this.#tenants.has(tenantId)) return 'unknown tenant';
		if (request.get('client_id') !== this.#app.clientId) return 'unknown client';
		if (!this.#redirectUris.has(request.get('redirect_uri') ?? '')) {
			return 'unregistered redirect URI';
		}
		const scopes = (request.get('scope') ?? '').split(' ').filter((scope) => scope !== '');
		if (scopes.length === 0) return 'no scope';
		if (
			scopes.some((scope) => !OPEN_ID_SCOPES.has(scope) && !scope.startsWith(GRAPH_SCOPE_PREFIX))
		) {
			return 'unknown scope';
		}
		return null;
	}

	// A tenant admin's answer to the admin consent page: "Microsoft Entra ID requires a tenant
	// administrator to sign in to complete the request". The browser goes back to the app with
	// `admin_consent=True`, the tenant that consented, the permissions granted and the state; or, for
	// an administrator who declines, with an error and the same flag, as the page's example shows
	// (Microsoft identity platform admin consent protocols, updated 2026-12-05, read 2026-12-20). An
	// account that does not administer its tenant is not asked: the roles that may consent are those
	// of Grant tenant-wide admin consent to an application (updated 2026-12-07, read 2026-12-20).
	consent(
		tenantId: string,
		request: URLSearchParams,
		email: string,
		decision: ConsentDecision
	): ConsentOutcome {
		const problem = this.findConsentProblem(tenantId, request);
		if (problem !== null) return { ok: false, problem };
		const account = this.#findAccountByEmail(tenantId, email);
		if (account === undefined) return { ok: false, problem: 'unknown account' };
		if (!account.isAdmin) return { ok: false, problem: 'needs admin approval' };
		const redirect = new URL(request.get('redirect_uri') ?? '');
		const state = request.get('state');
		const answer: Record<string, string> =
			decision === 'accept'
				? { admin_consent: 'True', tenant: account.tenantId, scope: request.get('scope') ?? '' }
				: {
						admin_consent: 'True',
						error: 'consent_required',
						error_description: 'AADSTS65004: User declined to consent to access the app.'
					};
		if (decision === 'accept') this.#consentedTenants.add(account.tenantId);
		redirect.search = new URLSearchParams({
			...answer,
			...(state === null ? {} : { state })
		}).toString();
		return { ok: true, redirectTo: redirect.toString() };
	}

	// The organization Graph gives an account that signed in to its tenant, for the access token it
	// got, or null for a token the simulator did not issue.
	findOrganization(accessToken: string): SimulatedOrganization | null {
		const user = this.#accessTokens.get(accessToken);
		const tenant = user === undefined ? undefined : this.#tenants.get(user.tenantId);
		if (tenant === undefined) return null;
		return {
			id: tenant.id,
			displayName: tenant.name,
			verifiedDomains: (tenant.verifiedDomains ?? []).map((name, index) => ({
				capabilities: 'Email, OfficeCommunicationsOnline',
				isDefault: index === 0,
				isInitial: name.endsWith('.onmicrosoft.com'),
				name,
				type: 'Managed'
			}))
		};
	}

	// The sign-in page's answer. The onboarding app's page is also its consent page, which the account
	// accepts, for itself alone, or declines: the browser then goes back to the app with an error, which
	// tells an account that may consent from one that may not.
	signIn(
		tenantId: string,
		request: URLSearchParams,
		email: string,
		decision: ConsentDecision = 'accept'
	): SignInOutcome {
		const problem = this.findRequestProblem(tenantId, request);
		if (problem !== null) return { ok: false, problem };
		const clientId = request.get('client_id') ?? '';
		const redirectUri = request.get('redirect_uri') ?? '';
		const state = request.get('state') ?? '';
		const scopes = (request.get('scope') ?? '').split(' ').filter((scope) => scope !== '');
		const redirect = new URL(redirectUri);
		const isOnboarding = this.isOnboardingApp(clientId);
		const user = this.#findAccountByEmail(tenantId, email);
		if (user === undefined) return { ok: false, problem: 'unknown account' };
		if (isOnboarding && decision === 'decline') {
			const answer = user.isAdmin ? CONSENT_DECLINED : APPROVAL_NOT_GIVEN;
			redirect.search = new URLSearchParams({ ...answer, state }).toString();
			return { ok: true, redirectTo: redirect.toString() };
		}
		// "Some permissions are admin-restricted": an account that may not consent to them gets an
		// error message that says they're not authorized to consent to the app's permissions
		// (Microsoft identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05, read
		// 2026-12-24).
		if (isOnboarding && !this.#consentToOnboardingApp(user, scopes)) {
			return { ok: false, problem: 'needs admin approval' };
		}
		// An app that requires assignment lets only the accounts assigned to it sign in: "Specifies
		// whether an appRoleAssignment to a user or group is required before Microsoft Entra ID will
		// issue a user or access token to the application" (Update serviceprincipal, updated
		// 2026-05-19, read 2026-12-24).
		if (!isOnboarding && !this.directory.isSignInAllowed(user.tenantId, clientId, user.id)) {
			return { ok: false, problem: 'not assigned' };
		}
		// The sign-in of a guest account whose invitation is pending redeems it, and goes on: the bridge's
		// own sign-in URL, with the address as the login hint, sent a code to that address, gave the app's
		// permissions and a refresh token, and accepted the invitation, with no redemption URL opened (run
		// of 2026-12-22, docs/research/2026-12-23-tenant-setup-run.md, section 8.1, Q1). The simulator
		// plays no code: the page takes the address, as it does of any account.
		if (!isOnboarding) this.#pendingInvitations.delete(user.id);
		const code = randomBytes(32).toString('base64url');
		this.#codes.set(code, {
			user,
			clientId,
			redirectUri,
			codeChallenge: request.get('code_challenge') ?? '',
			scopes: isOnboarding ? this.#listOnboardingTokenScopes(user, scopes) : scopes,
			expiresAt: Date.now() + CODE_LIFETIME_MS
		});
		redirect.search = new URLSearchParams({ code, state }).toString();
		return { ok: true, redirectTo: redirect.toString() };
	}

	// The token endpoint. A code redeems once. It holds the tenant it was issued for, whichever
	// tenant's endpoint receives it, so that the bridge's own check of the tenant is what refuses
	// an account of another tenant.
	redeemCode(redemption: CodeRedemption): RedemptionOutcome {
		if (!this.#acceptsClient(redemption)) return { ok: false, error: 'invalid_client' };
		const issued = this.#codes.get(redemption.code);
		this.#codes.delete(redemption.code);
		if (
			issued === undefined ||
			this.#deletedUserIds.has(issued.user.id) ||
			issued.expiresAt < Date.now() ||
			issued.clientId !== redemption.clientId ||
			issued.redirectUri !== redemption.redirectUri ||
			issued.codeChallenge !== makeCodeChallenge(redemption.codeVerifier)
		) {
			return { ok: false, error: 'invalid_grant' };
		}
		const issuedTokens = this.#issueTokens(issued.user, issued.scopes);
		if (issuedTokens.ok && this.isOnboardingApp(issued.clientId)) {
			this.#onboardingTokens.set(issuedTokens.accessToken, issued.scopes);
		}
		return issuedTokens;
	}

	// The account and the permissions an access token of the onboarding app carries, or null for any
	// other token: what Graph checks of a tenant admin's session before it lets a call through.
	findOnboardingAccess(
		accessToken: string
	): { readonly user: SimulatedUser; readonly scopes: readonly string[] } | null {
		const scopes = this.#onboardingTokens.get(accessToken);
		const user = this.#accessTokens.get(accessToken);
		return scopes === undefined || user === undefined ? null : { user, scopes };
	}

	// The token endpoint's refresh grant. A refresh token serves once: the new one replaces it, so
	// a bridge that keeps an old one loses the link. One that asks for a permission the tenant admin
	// did not consent to fails, and leaves the refresh token to serve (run R11, 2026-12-12). A
	// refresh token it never issued comes from a bridge process that plays Teams with another
	// simulator, as a test's extra process on the stack's database does: where every process would
	// share one Microsoft, it answers as a busy one, which leaves the link as it is.
	async refresh(refresh: TokenRefresh): Promise<RedemptionOutcome> {
		await this.waitToAnswer();
		if (!this.#acceptsClient(refresh)) return { ok: false, error: 'invalid_client' };
		const user = this.#refreshTokens.get(refresh.refreshToken);
		if (user === undefined) {
			const isRetired = this.#retiredRefreshTokens.has(refresh.refreshToken);
			return { ok: false, error: isRetired ? 'invalid_grant' : 'temporarily_unavailable' };
		}
		if (this.#deletedUserIds.has(user.id)) return { ok: false, error: 'invalid_grant' };
		const consented = this.#listConsentedScopes(user.tenantId);
		if (refresh.scopes.some((scope) => !consented.has(scope))) {
			return { ok: false, error: 'consent_required' };
		}
		this.#retireRefreshToken(refresh.refreshToken);
		const issued = this.#issueTokens(user, refresh.scopes);
		if (issued.ok && FILE_SCOPES.every((scope) => refresh.scopes.includes(scope))) {
			this.#fileAccessTokens.add(issued.accessToken);
		}
		if (issued.ok && PHOTO_SCOPES.every((scope) => refresh.scopes.includes(scope))) {
			this.#photoAccessTokens.add(issued.accessToken);
		}
		if (issued.ok && EDIT_SCOPES.every((scope) => refresh.scopes.includes(scope))) {
			this.#editAccessTokens.add(issued.accessToken);
		}
		return issued;
	}

	// What revoking the account's sessions does to its refresh tokens: "This action revokes all
	// refresh tokens" (Refresh tokens in the Microsoft identity platform, updated 2026-12-10, read
	// 2026-12-13). The same page has a guest account's revoked in its home tenant, not in the tenant
	// that invited it. The access tokens issued serve until they expire, as Graph, which takes no
	// claims challenge from a client that does not declare it can, would let them (Claims challenges,
	// updated 2026-12-05, read 2026-12-13).
	revokeRefreshTokens(userId: string): boolean {
		const user = this.findUserById(userId);
		if (user === null) return false;
		for (const [token, owner] of this.#refreshTokens) {
			if (owner.id === user.id) this.#retireRefreshToken(token);
		}
		return true;
	}

	// A tenant admin deletes the account, as one may delete an internal user's guest account. No run
	// deleted one: the simulator refuses its sign-in, and answers its refresh `invalid_grant`, as
	// Entra answered the refresh of a disabled guest account in the run of T05 (2026-12-13,
	// docs/test-report.md). Its access tokens keep serving, as after a revocation, and its chats keep
	// it, what Teams does with them being unknown.
	deleteAccount(userId: string): boolean {
		const user = this.findUserById(userId);
		if (user === null) return false;
		this.#deletedUserIds.add(user.id);
		return true;
	}

	// Whether a tenant admin deleted the account: Microsoft keeps it for 30 days, which no test waits for.
	isDeleted(userId: string): boolean {
		return this.#deletedUserIds.has(userId);
	}

	// A tenant admin gives an account another address, as when its person's name changes: the account
	// stays the same, and so do its tokens.
	setEmail(userId: string, email: string): boolean {
		const index = this.#users.findIndex(({ id }) => id === userId);
		const user = this.#users[index];
		if (user === undefined) return false;
		this.#users[index] = { ...user, email };
		return true;
	}

	// A tenant admin takes an account's Teams licence away, or gives it back.
	setTeamsLicence(userId: string, isLicensed: boolean): boolean {
		const user = this.findUserById(userId);
		if (user === null) return false;
		if (isLicensed) this.#unlicensedUserIds.delete(user.id);
		else this.#unlicensedUserIds.add(user.id);
		return true;
	}

	// The account of the tenant, or of any tenant for `organizations`, that carries the address. A
	// deleted account signs in no more, and leaves its address to an account made after it.
	#findAccountByEmail(tenantId: string, email: string): SimulatedUser | undefined {
		return this.#users.find(
			(candidate) =>
				(tenantId === ANY_ORGANIZATION || candidate.tenantId === tenantId) &&
				candidate.email.toLowerCase() === email.toLowerCase() &&
				!this.#deletedUserIds.has(candidate.id)
		);
	}

	#retireRefreshToken(token: string): void {
		this.#refreshTokens.delete(token);
		this.#retiredRefreshTokens.add(token);
	}

	findAccount(accessToken: string): SimulatedUser | null {
		return this.#accessTokens.get(accessToken) ?? null;
	}

	// The account that asks Graph for Teams' data: its chats, their messages, its subscription. A 403
	// says that "the user is not licensed for the data being accessed", among other causes (Resolve
	// Microsoft Graph authorization errors, updated 2025-08-06, read 2026-12-30): the simulator gives it
	// to each of these calls of an account without a Teams licence, and leaves its sign-in, its files
	// and the profile photos, which are not Teams', as they were. Teams took minutes to refuse the
	// calls of such an account, and not all at once (run of T11, 2026-12-30): a scripted fault plays
	// one refused alone.
	findTeamsCaller(
		accessToken: string
	): { readonly user: SimulatedUser } | { readonly status: 401 | 403 } {
		const user = this.findAccount(accessToken);
		if (user === null) return { status: 401 };
		return this.#unlicensedUserIds.has(user.id) ? { status: 403 } : { user };
	}

	// Whether the access token came from a refresh that asked for FILE_SCOPES. Entra put every scope
	// the tenant consented to in the token of a refresh that asked for FILE_SCOPES alone (run R11,
	// 2026-12-12), so the access of a link's chats may read files too where the tenant consented,
	// which no run checked; the simulator lets only the access asked for them read files, the one
	// run R11 saw read them.
	hasFileAccess(accessToken: string): boolean {
		return this.#fileAccessTokens.has(accessToken);
	}

	// Whether the access token came from a refresh that asked for PHOTO_SCOPES. Once one had asked
	// for User.ReadBasic.All by name, the token of a refresh with the sign-in's scopes carried it too,
	// and read a photo (run R12, 2026-12-14); the simulator lets only the access asked for it read
	// photos, the one the bridge reads them with.
	hasPhotoAccess(accessToken: string): boolean {
		return this.#photoAccessTokens.has(accessToken);
	}

	// Whether the access token came from a refresh that asked for EDIT_SCOPES. Entra put every scope
	// the tenant had consented to in the token of a refresh that asked for other scopes (run R18,
	// 2026-12-25: a refresh for User.Read alone gave a token that carried Chat.ReadWrite), so that
	// the access of a link's chats may edit too where the tenant consented, which the run did not
	// try with the bridge's app; the simulator lets only the access asked for them edit and delete,
	// the one the bridge edits and deletes with.
	hasEditAccess(accessToken: string): boolean {
		return this.#editAccessTokens.has(accessToken);
	}

	// Every token issued, for tests to hide them as canaries.
	listIssuedTokens(): string[] {
		return [...this.#accessTokens.keys(), ...this.#refreshTokens.keys()];
	}

	// What a test scripts, faults, delay, health, the client's rejection and the licences taken away, is
	// left out.
	getState(): MicrosoftState {
		return {
			users: this.#users,
			codes: this.#codes,
			accessTokens: this.#accessTokens,
			refreshTokens: this.#refreshTokens,
			retiredRefreshTokens: this.#retiredRefreshTokens,
			deletedUserIds: this.#deletedUserIds,
			pendingInvitationUserIds: this.#pendingInvitations,
			fileConsents: this.#fileConsents,
			fileAccessTokens: this.#fileAccessTokens,
			photoConsents: this.#photoConsents,
			photoAccessTokens: this.#photoAccessTokens,
			editConsents: this.#editConsents,
			editAccessTokens: this.#editAccessTokens,
			photos: this.#photos
		};
	}

	restoreState(state: MicrosoftState): void {
		replaceItems(this.#users, state.users);
		replaceEntries(this.#codes, state.codes);
		replaceEntries(this.#accessTokens, state.accessTokens);
		replaceEntries(this.#refreshTokens, state.refreshTokens);
		replaceMembers(this.#retiredRefreshTokens, state.retiredRefreshTokens);
		replaceMembers(this.#deletedUserIds, state.deletedUserIds);
		replaceMembers(this.#pendingInvitations, state.pendingInvitationUserIds);
		replaceMembers(this.#fileConsents, state.fileConsents);
		replaceMembers(this.#fileAccessTokens, state.fileAccessTokens);
		replaceMembers(this.#photoConsents, state.photoConsents);
		replaceMembers(this.#photoAccessTokens, state.photoAccessTokens);
		replaceMembers(this.#editConsents, state.editConsents);
		replaceMembers(this.#editAccessTokens, state.editAccessTokens);
		replaceEntries(this.#photos, state.photos);
	}

	// The scopes that a refresh of the bridge's app may ask for in the tenant: the sign-in's, which each
	// account consents to as it signs in, FILE_SCOPES, PHOTO_SCOPES and EDIT_SCOPES once a test consented to
	// them by its controls, and whatever the app's grant for every account holds in the directory, which a
	// session writes where a box of its page was ticked.
	#listConsentedScopes(tenantId: string): ReadonlySet<string> {
		return new Set([
			...SIGN_IN_SCOPES,
			...(this.#fileConsents.has(tenantId) ? FILE_SCOPES : []),
			...(this.#photoConsents.has(tenantId) ? PHOTO_SCOPES : []),
			...(this.#editConsents.has(tenantId) ? EDIT_SCOPES : []),
			...this.directory.listAllAccountsGrantScopes(tenantId, this.#app.clientId)
		]);
	}

	// The app's own credentials, unless a test made the token endpoint reject them: its secret, or
	// an assertion its certificate's key signed for the token endpoint of the tenant the request
	// concerns, when the code or the refresh token names one, as Microsoft checks it.
	#acceptsClient(client: ClientAuthentication): boolean {
		if (this.#isClientRejected) return false;
		const onboarding = this.#onboarding;
		if (onboarding !== null && client.clientId === onboarding.clientId) {
			return (
				'clientAssertion' in client &&
				isValidClientAssertion(client.clientAssertion, {
					clientId: onboarding.clientId,
					certificate: onboarding.certificate,
					isTokenEndpoint: (audience) => this.#isTokenEndpoint(audience)
				})
			);
		}
		if (client.clientId !== this.#app.clientId) return false;
		const certificate = this.#knownCertificate;
		if (certificate === null) {
			return (
				'secret' in this.#app.credential &&
				'clientSecret' in client &&
				client.clientSecret === this.#app.credential.secret
			);
		}
		return (
			'clientAssertion' in client &&
			isValidClientAssertion(client.clientAssertion, {
				clientId: this.#app.clientId,
				certificate,
				isTokenEndpoint: (audience) => this.#isTokenEndpoint(audience)
			})
		);
	}

	// A token endpoint of a tenant the simulator plays, at its address, as Microsoft's
	// `https://login.microsoftonline.com/{tenant}/oauth2/v2.0/token`: the simulator does not know
	// which tenant's endpoint a request reached, as Microsoft would, since the adapter calls it in
	// the bridge's process.
	#isTokenEndpoint(audience: string): boolean {
		const authority = this.#app.authorityUrl.replace(/\/+$/, '');
		return [ANY_ORGANIZATION, ...this.#tenants.keys()].some(
			(tenantId) => audience === `${authority}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`
		);
	}

	// An account consents to the onboarding app for itself alone, as a tenant admin does on its
	// consent page: the app's enterprise application joins the account's tenant if it was not there,
	// with a grant of the permissions for that account. Only an account that administers its tenant
	// consents to them, since they are admin-restricted.
	#consentToOnboardingApp(user: SimulatedUser, scopes: readonly string[]): boolean {
		const onboarding = this.#onboarding;
		if (onboarding === null || !user.isAdmin) return false;
		return this.directory.consentForAccount(user.tenantId, onboarding.clientId, user.id, scopes);
	}

	// What a token of the onboarding app carries: what the sign-in asked, and, where the app plays
	// Entra's accumulation, what the account consented to before, which the grant that the consent
	// above just updated holds.
	#listOnboardingTokenScopes(user: SimulatedUser, asked: readonly string[]): readonly string[] {
		const onboarding = this.#onboarding;
		if (onboarding?.carriesEarlierConsents !== true) return asked;
		const application = this.directory.findApplicationByAppId(user.tenantId, onboarding.clientId);
		const held =
			application === null
				? undefined
				: this.directory
						.listGrantsOf(user.tenantId, application.id)
						.find((grant) => grant.consentType === 'Principal' && grant.principalId === user.id);
		return held === undefined ? asked : held.scope.split(' ');
	}

	#issueTokens(user: SimulatedUser, scopes: readonly string[]): RedemptionOutcome {
		const accessToken = randomBytes(32).toString('base64url');
		const refreshToken = randomBytes(32).toString('base64url');
		this.#accessTokens.set(accessToken, user);
		this.#refreshTokens.set(refreshToken, user);
		return { ok: true, accessToken, refreshToken, scopes };
	}
}
