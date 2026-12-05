import { createHash } from 'node:crypto';

import { makeUrlUnder } from '../infra/url.js';

// The TeamsAdapter, the brief's product port: what the bridge asks of Microsoft Teams. Two
// adapters implement it: the simulator, and Graph (#19).

// The delegated permissions the bridge asks for at sign-in, and no other.
export const SIGN_IN_SCOPES = [
	'User.Read',
	'offline_access',
	'Chat.Read',
	'ChatMessage.Send',
	'Chat.Create',
	'ChatMember.ReadWrite'
] as const;

// The operations an adapter may lack for a link. Each answers UNSUPPORTED when it does, never a
// simulated success.
export const CAPABILITIES = [
	'sendMessage',
	'receiveEvents',
	'resolveIdentity',
	'createChat',
	'listMembers',
	'addMember',
	'removeMember'
] as const;

export type Capability = (typeof CAPABILITIES)[number];

export type TeamsUserType = 'Member' | 'Guest';

// The Teams account a sign-in gave, with the email address it carries.
export interface TeamsAccount {
	readonly id: string;
	readonly tenantId: string;
	readonly type: TeamsUserType;
	readonly email: string;
}

export interface SignInRequest {
	readonly tenantId: string;
	readonly state: string;
	readonly codeChallenge: string;
	readonly loginHint: string;
	readonly redirectUri: string;
}

export interface CompletedSignIn {
	readonly tenantId: string;
	readonly code: string;
	readonly codeVerifier: string;
	readonly redirectUri: string;
}

export interface Connection {
	readonly account: TeamsAccount;
	readonly refreshToken: string;
}

export interface LinkedAccount {
	readonly tenantId: string;
	readonly teamsUserId: string;
}

export type AdapterFailure = 'REFUSED' | 'UNSUPPORTED';

export type AdapterResult<T> =
	| { readonly ok: true; readonly value: T }
	| { readonly ok: false; readonly failure: AdapterFailure };

export interface TeamsAdapter {
	// The address of the tenant's sign-in page for this authorization code request.
	makeAuthorizeUrl(request: SignInRequest): string;
	// Redeems the code of a completed sign-in and reads the account that signed in.
	connect(signIn: CompletedSignIn): Promise<AdapterResult<Connection>>;
	listCapabilities(link: LinkedAccount): Promise<AdapterResult<readonly Capability[]>>;
	// Whether the adapter reaches Microsoft, whatever the state of each link: readiness depends on it.
	isHealthy(): Promise<boolean>;
}

// The authorization endpoint's address and parameters under the OAuth 2.0 authorization code flow
// with PKCE (RFC 7636), at the given authority. The Graph adapter's contract run (#19) checks them
// against the Microsoft identity platform.
export function makeAuthorizeUrlAt(
	authority: string,
	clientId: string,
	request: SignInRequest
): string {
	const url = makeUrlUnder(
		authority,
		`${encodeURIComponent(request.tenantId)}/oauth2/v2.0/authorize`
	);
	url.search = new URLSearchParams({
		client_id: clientId,
		response_type: 'code',
		redirect_uri: request.redirectUri,
		response_mode: 'query',
		scope: SIGN_IN_SCOPES.join(' '),
		state: request.state,
		code_challenge: request.codeChallenge,
		code_challenge_method: 'S256',
		login_hint: request.loginHint
	}).toString();
	return url.toString();
}

// The S256 code challenge of a PKCE verifier (RFC 7636).
export function makeCodeChallenge(codeVerifier: string): string {
	return createHash('sha256').update(codeVerifier).digest('base64url');
}
