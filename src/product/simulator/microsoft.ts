import { randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

import { isValidClientAssertion } from '../client-assertion.js';
import {
	FILE_SCOPES,
	makeCodeChallenge,
	PHOTO_SCOPES,
	SIGN_IN_SCOPES,
	type Capability,
	type ImageContent,
	type TeamsAdapter,
	type TeamsUserType
} from '../port.js';
import { replaceEntries, replaceItems, replaceMembers } from './replace.js';

const CODE_LIFETIME_MS = 5 * 60_000;

// The port's operations that call Microsoft, each of which tests may script faults on.
export const CALLING_OPERATIONS = [
	'connect',
	'refreshAccess',
	'refreshFileAccess',
	'refreshPhotoAccess',
	'createChat',
	'sendMessage',
	'sendImage',
	'sendFileUrl',
	'sendReply',
	'setReaction',
	'unsetReaction',
	'createSubscription',
	'renewSubscription',
	'deleteSubscription',
	'readMessage',
	'readImage',
	'readFile',
	'readUserPhoto',
	'listMembers',
	'listChatsSince',
	'listMessagesModified',
	'listRecentMessages'
] as const satisfies readonly (keyof TeamsAdapter)[];

export type CallingOperation = (typeof CALLING_OPERATIONS)[number];

// What may befall a call on its way to Microsoft: a 429, with the seconds of its Retry-After or
// without one; a 400 Microsoft refuses it with, as it refuses a subscription whose notification
// URL failed its validation; a 401, as Graph answers an access token it does not take, one it
// never issued in the contract run of 2026-12-13, or a 401 with a claims challenge, which Graph
// sends only to an app that declared it can handle one (Claims challenges, updated 2026-12-05, read
// 2026-12-13), which the bridge does not; a 403, as Graph answers a subscription's creation past a
// quota of subscriptions; a request that never reaches Microsoft; or one whose answer is lost once
// Microsoft acted on it.
export type ScriptedFault =
	| { readonly kind: 'rate_limited'; readonly retryAfterSeconds: number | null }
	| { readonly kind: 'refused' }
	| { readonly kind: 'unauthorized' }
	| { readonly kind: 'claims_challenge' }
	| { readonly kind: 'forbidden' }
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

// How a request to the token endpoint proves the app: its secret, or an assertion its
// certificate's key signed for a tenant's token endpoint.
export type ClientAuthentication =
	| { readonly clientId: string; readonly clientSecret: string }
	| { readonly clientId: string; readonly clientAssertion: string };

export interface SimulatedTenant {
	readonly id: string;
	readonly name: string;
}

export interface SimulatedUser {
	readonly id: string;
	readonly tenantId: string;
	readonly type: TeamsUserType;
	readonly email: string;
	readonly displayName: string;
	// The operations the account's links lack.
	readonly lacks: readonly Capability[];
}

export interface NewUser {
	readonly email: string;
	readonly type: TeamsUserType;
	readonly displayName: string;
	readonly lacks: readonly Capability[];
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

export type RedemptionOutcome =
	| { readonly ok: true; readonly accessToken: string; readonly refreshToken: string }
	| { readonly ok: false; readonly error: TokenError };

export interface IssuedCode {
	readonly user: SimulatedUser;
	readonly clientId: string;
	readonly redirectUri: string;
	readonly codeChallenge: string;
	readonly expiresAt: number;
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
	readonly fileConsents: ReadonlySet<string>;
	readonly fileAccessTokens: ReadonlySet<string>;
	readonly photoConsents: ReadonlySet<string>;
	readonly photoAccessTokens: ReadonlySet<string>;
	readonly photos: ReadonlyMap<string, ImageContent>;
}

// Microsoft's identity side as the simulator plays it, in memory: tenants with their members and
// guest accounts and the users' profile photos, the sign-in page's decisions, the token endpoint,
// and the account each access token reads.
export class SimulatedMicrosoft {
	readonly #app: SimulatedApp;
	readonly #tenants: ReadonlyMap<string, SimulatedTenant>;
	readonly #users: SimulatedUser[] = [];
	readonly #codes = new Map<string, IssuedCode>();
	readonly #accessTokens = new Map<string, SimulatedUser>();
	readonly #refreshTokens = new Map<string, SimulatedUser>();
	// The refresh tokens it issued that no longer serve: used once, or revoked.
	readonly #retiredRefreshTokens = new Set<string>();
	readonly #deletedUserIds = new Set<string>();
	readonly #faults = new Map<CallingOperation, ScriptedFault[]>();
	// The tenants whose tenant admin consented to FILE_SCOPES, which no sign-in asks for.
	readonly #fileConsents = new Set<string>();
	// The access tokens that read files.
	readonly #fileAccessTokens = new Set<string>();
	// The tenants whose tenant admin consented to PHOTO_SCOPES, which no sign-in asks for either.
	readonly #photoConsents = new Set<string>();
	// The access tokens that read profile photos.
	readonly #photoAccessTokens = new Set<string>();
	// The users' profile photos, by user id.
	readonly #photos = new Map<string, ImageContent>();
	#healthy = true;
	#delayMs = 0;
	// Whether the token endpoint rejects the app's own credentials, as when its secret expired.
	#isClientRejected = false;
	// The certificate the tenants know for an app that authenticates with one, which a test may
	// replace, as a tenant admin who replaced the app's certificate would.
	#knownCertificate: X509Certificate | null;

	constructor(app: SimulatedApp, tenants: readonly SimulatedTenant[]) {
		this.#app = app;
		this.#knownCertificate = 'certificate' in app.credential ? app.credential.certificate : null;
		this.#tenants = new Map(tenants.map((tenant) => [tenant.id, tenant]));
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
		const added = { id: randomUUID(), tenantId, ...user };
		this.#users.push(added);
		return added;
	}

	findUser(tenantId: string, userId: string): SimulatedUser | null {
		return this.#users.find((user) => user.tenantId === tenantId && user.id === userId) ?? null;
	}

	// A user's id is unique across tenants, as an Entra object id is.
	findUserById(userId: string): SimulatedUser | null {
		return this.#users.find((user) => user.id === userId) ?? null;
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

	// What is wrong with an authorization request the sign-in page receives, or null.
	findRequestProblem(tenantId: string, request: URLSearchParams): string | null {
		if (!this.#tenants.has(tenantId)) return 'unknown tenant';
		if (request.get('client_id') !== this.#app.clientId) return 'unknown client';
		if (request.get('redirect_uri') !== this.#app.redirectUri) return 'unregistered redirect URI';
		if (request.get('response_type') !== 'code') return 'unsupported response type';
		if (request.get('code_challenge_method') !== 'S256') return 'no S256 code challenge';
		if ((request.get('code_challenge') ?? '') === '') return 'no code challenge';
		if ((request.get('state') ?? '') === '') return 'no state';
		const scopes = new Set((request.get('scope') ?? '').split(' '));
		if (SIGN_IN_SCOPES.some((scope) => !scopes.has(scope))) return 'missing scopes';
		return null;
	}

	signIn(tenantId: string, request: URLSearchParams, email: string): SignInOutcome {
		const problem = this.findRequestProblem(tenantId, request);
		if (problem !== null) return { ok: false, problem };
		// A deleted account signs in no more, and leaves its address to an account made after it.
		const user = this.#users.find(
			(candidate) =>
				candidate.tenantId === tenantId &&
				candidate.email.toLowerCase() === email.toLowerCase() &&
				!this.#deletedUserIds.has(candidate.id)
		);
		if (user === undefined) return { ok: false, problem: 'unknown account' };
		const code = randomBytes(32).toString('base64url');
		this.#codes.set(code, {
			user,
			clientId: this.#app.clientId,
			redirectUri: this.#app.redirectUri,
			codeChallenge: request.get('code_challenge') ?? '',
			expiresAt: Date.now() + CODE_LIFETIME_MS
		});
		const redirect = new URL(this.#app.redirectUri);
		redirect.search = new URLSearchParams({ code, state: request.get('state') ?? '' }).toString();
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
		return this.#issueTokens(issued.user);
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
		const issued = this.#issueTokens(user);
		if (issued.ok && FILE_SCOPES.every((scope) => refresh.scopes.includes(scope))) {
			this.#fileAccessTokens.add(issued.accessToken);
		}
		if (issued.ok && PHOTO_SCOPES.every((scope) => refresh.scopes.includes(scope))) {
			this.#photoAccessTokens.add(issued.accessToken);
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

	#retireRefreshToken(token: string): void {
		this.#refreshTokens.delete(token);
		this.#retiredRefreshTokens.add(token);
	}

	findAccount(accessToken: string): SimulatedUser | null {
		return this.#accessTokens.get(accessToken) ?? null;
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

	// Every token issued, for tests to hide them as canaries.
	listIssuedTokens(): string[] {
		return [...this.#accessTokens.keys(), ...this.#refreshTokens.keys()];
	}

	// What a test scripts, faults, delay, health and the client's rejection, is left out.
	getState(): MicrosoftState {
		return {
			users: this.#users,
			codes: this.#codes,
			accessTokens: this.#accessTokens,
			refreshTokens: this.#refreshTokens,
			retiredRefreshTokens: this.#retiredRefreshTokens,
			deletedUserIds: this.#deletedUserIds,
			fileConsents: this.#fileConsents,
			fileAccessTokens: this.#fileAccessTokens,
			photoConsents: this.#photoConsents,
			photoAccessTokens: this.#photoAccessTokens,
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
		replaceMembers(this.#fileConsents, state.fileConsents);
		replaceMembers(this.#fileAccessTokens, state.fileAccessTokens);
		replaceMembers(this.#photoConsents, state.photoConsents);
		replaceMembers(this.#photoAccessTokens, state.photoAccessTokens);
		replaceEntries(this.#photos, state.photos);
	}

	// The sign-in's scopes, which each account consents to as it signs in, and FILE_SCOPES and
	// PHOTO_SCOPES once the tenant admin consented to them.
	#listConsentedScopes(tenantId: string): ReadonlySet<string> {
		return new Set([
			...SIGN_IN_SCOPES,
			...(this.#fileConsents.has(tenantId) ? FILE_SCOPES : []),
			...(this.#photoConsents.has(tenantId) ? PHOTO_SCOPES : [])
		]);
	}

	// The app's own credentials, unless a test made the token endpoint reject them: its secret, or
	// an assertion its certificate's key signed for the token endpoint of the tenant the request
	// concerns, when the code or the refresh token names one, as Microsoft checks it.
	#acceptsClient(client: ClientAuthentication): boolean {
		if (this.#isClientRejected || client.clientId !== this.#app.clientId) return false;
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
		return [...this.#tenants.keys()].some(
			(tenantId) => audience === `${authority}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`
		);
	}

	#issueTokens(user: SimulatedUser): RedemptionOutcome {
		const accessToken = randomBytes(32).toString('base64url');
		const refreshToken = randomBytes(32).toString('base64url');
		this.#accessTokens.set(accessToken, user);
		this.#refreshTokens.set(refreshToken, user);
		return { ok: true, accessToken, refreshToken };
	}
}
