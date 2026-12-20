// A person the SSO vouches for, as its userinfo tells them. The address is what the platform
// matches to the roles, and the session is what a back-channel logout names.
export interface Identity {
	readonly subject: string;
	readonly email: string;
	readonly name: string | null;
	readonly sessionId: string;
	readonly expiresAt: Date;
}

// What a person may do in the console: a platform admin's scope is every organization. The
// organization admin's role, whose scope is their own organization, comes with the directory of
// Twake Workplace.
export type ConsoleRole = 'platform-admin';

export interface ConsolePerson extends Identity {
	readonly roles: readonly ConsoleRole[];
	// The hash of the access token the person came with, which their sign-out revokes.
	readonly tokenHash: string;
}

export function computeRoles(identity: Identity, platformAdmins: readonly string[]): ConsoleRole[] {
	return platformAdmins.includes(identity.email.toLowerCase()) ? ['platform-admin'] : [];
}
