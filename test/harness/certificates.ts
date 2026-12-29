import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A self-signed certificate and its private key, as an app registration's certificate credential
// holds one, in PEM.
export interface TestCertificate {
	readonly certificatePem: string;
	readonly privateKeyPem: string;
}

// Made by openssl, which the test machines have, at once: a test file needs it before its stack
// starts. `-nodes` rather than OpenSSL 3's `-noenc`, which macOS's LibreSSL lacks.
export function makeTestCertificate(days = 2): TestCertificate {
	const directory = mkdtempSync(join(tmpdir(), 'ttc-certificate-'));
	try {
		const keyFile = join(directory, 'key.pem');
		const certificateFile = join(directory, 'certificate.pem');
		execFileSync(
			'openssl',
			[
				'req',
				'-x509',
				'-newkey',
				'rsa:2048',
				'-nodes',
				'-keyout',
				keyFile,
				'-out',
				certificateFile,
				'-days',
				String(days),
				'-subj',
				'/CN=twake-teams-connect-test'
			],
			{ stdio: 'ignore' }
		);
		return {
			certificatePem: readFileSync(certificateFile, 'utf8'),
			privateKeyPem: readFileSync(keyFile, 'utf8')
		};
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
}

// A line from the middle of the key's base64 body, which no log line or report may hold: the
// first lines are the PKCS #8 header and the public modulus, which the certificate shows too.
export function getKeyCanary(privateKeyPem: string): string {
	const body = privateKeyPem
		.split('\n')
		.filter((line) => line.length > 0 && !line.startsWith('-----'));
	const line = body[Math.floor(body.length / 2)];
	if (line === undefined || line.length < 32) throw new Error('The private key has no body');
	return line;
}

// The three settings that name an onboarding app to a platform, and a line of its private key, which
// the test hides as a canary: for a suite whose platform must know the app and runs no session of it.
export interface OnboardingSettings {
	readonly settings: Readonly<Record<string, string>>;
	readonly keyCanary: string;
}

export function makeOnboardingSettings(): OnboardingSettings {
	const { certificatePem, privateKeyPem } = makeTestCertificate();
	return {
		settings: {
			ONBOARDING_MICROSOFT_CLIENT_ID: randomUUID(),
			ONBOARDING_MICROSOFT_CLIENT_CERTIFICATE: certificatePem,
			ONBOARDING_MICROSOFT_CLIENT_PRIVATE_KEY: privateKeyPem
		},
		keyCanary: getKeyCanary(privateKeyPem)
	};
}
