// The certificates that LINAGORA's Microsoft apps prove themselves with, as the platform tells them at
// GET /console/api/credentials.
export const CREDENTIAL_NAMES = ['bridge_certificate', 'onboarding_certificate'] as const;
export type CredentialName = (typeof CREDENTIAL_NAMES)[number];

// Thirty days before its end, a certificate is to be renewed.
export const CREDENTIAL_STATES = ['valid', 'ending', 'ended'] as const;
export type CredentialState = (typeof CREDENTIAL_STATES)[number];

export interface Credential {
	readonly name: CredentialName;
	// In ISO 8601.
	readonly endsAt: string;
	readonly state: CredentialState;
}
