import { z } from 'zod';

import { SIGN_IN_SCOPES } from '../../../src/product/port.js';

export const GRAPH_DEFAULT_SCOPE = 'https://graph.microsoft.com/.default';
const GRAPH_RESOURCE = 'https://graph.microsoft.com/';

// The delegated permissions of the onboarding app, as scripts/setup-linagora-app.ps1 registers them
// ($OnboardingScopes, which the test of the run compares with this list).
export const ONBOARDING_SCOPES = [
	'User.Read',
	'User.ReadBasic.All',
	'Application.Read.All',
	'Application.ReadWrite.All',
	'AppRoleAssignment.ReadWrite.All',
	'DelegatedPermissionGrant.ReadWrite.All',
	'User.Invite.All',
	'User.DeleteRestore.All'
] as const;

// The permission of the read of a guest account's invitation state, which the registration does not
// declare: the run asks for it to make that read.
export const ACCOUNT_STATE_SCOPES = ['User.ReadWrite.All'] as const;

// The permissions of the team's calls, which the registration does not declare: the run asks for
// them to make those calls.
export const TEAM_SCOPES = [
	'Team.Create',
	'TeamMember.Read.All',
	'TeamMember.ReadWriteNonOwnerRole.All'
] as const;

// What the setup's sign-in asks for at once.
export const SETUP_SCOPES = [
	...ONBOARDING_SCOPES,
	...ACCOUNT_STATE_SCOPES,
	...TEAM_SCOPES
] as const;

// What every sign-in of the run carries besides the permission a question is about: the OpenID
// Connect scopes, the refresh token's, and the one that lets an account read its own profile.
const BASIC_SCOPES: ReadonlySet<string> = new Set(
	['openid', 'profile', 'email', 'offline_access', 'User.Read'].map((scope) => scope.toLowerCase())
);

export const scopeName = z.string().regex(/^[A-Za-z0-9._:/-]+$/, 'Not a scope name');

// Which permissions a sign-in asks for: the app's registered ones all at once, which is static
// consent, the bridge's or the setup's own, or the names of the few that a question is about,
// alone or together, which is dynamic consent.
export const scopeSelection = z
	.union([z.enum(['default', 'setup', 'bridge']), z.array(scopeName).min(1).max(20)])
	.default('default');

export type ScopeSelection = z.output<typeof scopeSelection>;

export function resolveScopes(selection: ScopeSelection): readonly string[] {
	if (selection === 'default') return [GRAPH_DEFAULT_SCOPE];
	if (selection === 'setup') return SETUP_SCOPES;
	if (selection === 'bridge') return SIGN_IN_SCOPES;
	return selection;
}

// A permission by its name, with Graph's address taken off where a token answer gives it so.
export function normalizeScope(scope: string): string {
	return scope.toLowerCase().startsWith(GRAPH_RESOURCE.toLowerCase())
		? scope.slice(GRAPH_RESOURCE.length)
		: scope;
}

// The permissions a token answer says its access token is valid for. Microsoft documents the
// answer's `scope` as optional and "non-standard": where it is left out, the token is for the
// scopes of the request (Microsoft identity platform and OAuth 2.0 authorization code flow, updated
// 2026-12-05, read 2026-12-22). Nothing is then known of what the token covers, and the run says so,
// null, and does not read the access token to find out: Microsoft asks clients to treat it as an
// opaque string, and a token for one of its APIs may not be a JWT at all (Access tokens in the
// Microsoft identity platform, updated 2026-12-17, read 2026-12-22).
export function readGrantedScopes(scope: string | undefined): string[] | null {
	if (scope === undefined) return null;
	return scope
		.split(' ')
		.filter((one) => one !== '')
		.map(normalizeScope);
}

// The permissions of a token beyond the basics.
export function listBeyondBasics(granted: readonly string[]): string[] {
	return granted.filter((scope) => !BASIC_SCOPES.has(scope.toLowerCase()));
}

// Whether the permission a question is about is the only one the token carries beyond the basics.
export function isAlone(granted: readonly string[], permission: string): boolean {
	const beyond = listBeyondBasics(granted);
	const wanted = normalizeScope(permission).toLowerCase();
	return beyond.length === 1 && beyond[0]?.toLowerCase() === wanted;
}
