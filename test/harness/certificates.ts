import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

// A certificate authority of its own, as a managed database's provider has one, and the certificate
// it signed for a server that clients reach at the name or the address that `subjectAltName` lists,
// as openssl writes it: `IP:127.0.0.1`, `DNS:db.example.test`. The files are in a folder that the
// caller removes.
export interface TestAuthority {
	readonly directory: string;
	// The authority's certificate, which a client trusts to trust the server's.
	readonly authorityFile: string;
	readonly serverCertificateFile: string;
	readonly serverKeyFile: string;
}

export function makeTestAuthority(subjectAltName: string, days = 2): TestAuthority {
	const directory = mkdtempSync(join(tmpdir(), 'ttc-authority-'));
	const inDirectory = (name: string): string => join(directory, name);
	const openssl = (args: readonly string[]): void => {
		execFileSync('openssl', args, { stdio: 'ignore' });
	};
	try {
		// Configurations of ours, since the machines that run the tests do not share openssl's own, and
		// each request's name is in its file: LibreSSL, which macOS ships, ignores -subj when the file
		// names the subject.
		writeFileSync(
			inDirectory('authority.cnf'),
			[
				'[req]',
				'distinguished_name = name',
				'prompt = no',
				'x509_extensions = authority',
				'[name]',
				'CN = twake-teams-connect-test-authority',
				'[authority]',
				'basicConstraints = critical,CA:TRUE',
				'keyUsage = critical,keyCertSign,cRLSign'
			].join('\n')
		);
		writeFileSync(
			inDirectory('server-request.cnf'),
			[
				'[req]',
				'distinguished_name = name',
				'prompt = no',
				'[name]',
				'CN = twake-teams-connect-test-server'
			].join('\n')
		);
		writeFileSync(
			inDirectory('server-extensions.cnf'),
			[
				`subjectAltName = ${subjectAltName}`,
				'basicConstraints = CA:FALSE',
				'extendedKeyUsage = serverAuth'
			].join('\n')
		);
		openssl([
			'req',
			'-x509',
			'-newkey',
			'rsa:2048',
			'-nodes',
			'-config',
			inDirectory('authority.cnf'),
			'-keyout',
			inDirectory('authority.key'),
			'-out',
			inDirectory('authority.crt'),
			'-days',
			String(days)
		]);
		openssl([
			'req',
			'-new',
			'-newkey',
			'rsa:2048',
			'-nodes',
			'-config',
			inDirectory('server-request.cnf'),
			'-keyout',
			inDirectory('server.key'),
			'-out',
			inDirectory('server.csr')
		]);
		openssl([
			'x509',
			'-req',
			'-in',
			inDirectory('server.csr'),
			'-CA',
			inDirectory('authority.crt'),
			'-CAkey',
			inDirectory('authority.key'),
			'-CAcreateserial',
			'-extfile',
			inDirectory('server-extensions.cnf'),
			'-out',
			inDirectory('server.crt'),
			'-days',
			String(days)
		]);
	} catch (error: unknown) {
		rmSync(directory, { recursive: true, force: true });
		throw error;
	}
	return {
		directory,
		authorityFile: inDirectory('authority.crt'),
		serverCertificateFile: inDirectory('server.crt'),
		serverKeyFile: inDirectory('server.key')
	};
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
