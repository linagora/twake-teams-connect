// A person the SSO vouches for, as its userinfo tells them. The address is what the platform
// matches to the roles, and the session is what a back-channel logout names.
export interface Identity {
	readonly subject: string;
	readonly email: string;
	readonly name: string | null;
	readonly sessionId: string;
	readonly expiresAt: Date;
}

// What a person may do in the console: a platform admin's scope is every organization, an
// organization admin's is the organizations whose owner or admin Twake Workplace's directory says
// they are.
export type PlatformAdminRole = 'platform-admin';
export type ConsoleRole = PlatformAdminRole | 'organization-admin';

export interface ConsolePerson extends Identity {
	// The roles the platform's own settings give, which are a platform admin's: an organization
	// admin's depend on the directory, which `context.fetchAccess` asks for the routes that need it.
	readonly roles: readonly PlatformAdminRole[];
	// The hash of the access token the person came with, which their sign-out revokes.
	readonly tokenHash: string;
}

export function computeRoles(
	identity: Identity,
	platformAdmins: readonly string[]
): PlatformAdminRole[] {
	return platformAdmins.includes(identity.email.toLowerCase()) ? ['platform-admin'] : [];
}
