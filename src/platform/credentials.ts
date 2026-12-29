import { isCertificateClient, type ConfidentialClient } from '../config.js';
import type { CredentialEnd } from '../infra/credential-ends.js';
import type { PlatformConfig } from './config.js';

// The certificates of LINAGORA's two apps, which the platform holds: the one its bridges act through,
// and the onboarding app's.
export type PlatformCredential = 'bridge_certificate' | 'onboarding_certificate';

export type PlatformCredentialEnd = CredentialEnd<PlatformCredential>;

// When each certificate of the platform's settings ends. A client secret, which an environment may
// have in a certificate's place, does not tell its own end.
export function listCredentialEnds({
	microsoft,
	onboarding
}: Pick<PlatformConfig, 'microsoft' | 'onboarding'>): readonly PlatformCredentialEnd[] {
	return [
		...findCertificateEnd('bridge_certificate', microsoft.client),
		...findCertificateEnd('onboarding_certificate', onboarding)
	];
}

function findCertificateEnd(
	credential: PlatformCredential,
	client: ConfidentialClient | null
): readonly PlatformCredentialEnd[] {
	if (client === null || !isCertificateClient(client)) return [];
	return [{ credential, endsAt: client.credential.certificate.validToDate }];
}
