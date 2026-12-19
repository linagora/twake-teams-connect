import { describe, expect, it } from 'vitest';

import { isCertificateClient, loadConfidentialClient } from '../src/config.js';
import { getKeyCanary, makeTestCertificate } from './harness/certificates.js';

// In capitals, as an admin may copy it: Microsoft gives app ids in lowercase.
const CLIENT_ID = 'A3B1C2D4-0E5F-4A6B-8C7D-9E0F1A2B3C4D';

describe("the app registration's settings, as the contract suite against Graph reads them", () => {
	it('takes a certificate with its private key, or a client secret, and the client id in lowercase', () => {
		const certificate = makeTestCertificate();

		const withCertificate = loadConfidentialClient({
			MICROSOFT_CLIENT_ID: CLIENT_ID,
			MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: certificate.privateKeyPem
		});
		const withSecret = loadConfidentialClient({
			MICROSOFT_CLIENT_ID: CLIENT_ID,
			MICROSOFT_CLIENT_SECRET: 'a client secret'
		});

		expect(withCertificate.ok && isCertificateClient(withCertificate.value)).toBe(true);
		expect(withCertificate.ok && withCertificate.value.clientId).toBe(CLIENT_ID.toLowerCase());
		expect(withSecret).toEqual({
			ok: true,
			value: { clientId: CLIENT_ID.toLowerCase(), clientSecret: 'a client secret' }
		});
	});

	it("refuses a key that is not the certificate's, or a secret beside a certificate, naming the setting and never the key", () => {
		const certificate = makeTestCertificate();
		const otherKey = makeTestCertificate().privateKeyPem;

		const mismatched = loadConfidentialClient({
			MICROSOFT_CLIENT_ID: CLIENT_ID,
			MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: otherKey
		});
		const both = loadConfidentialClient({
			MICROSOFT_CLIENT_ID: CLIENT_ID,
			MICROSOFT_CLIENT_SECRET: 'a client secret',
			MICROSOFT_CLIENT_CERTIFICATE: certificate.certificatePem,
			MICROSOFT_CLIENT_PRIVATE_KEY: certificate.privateKeyPem
		});

		expect(mismatched).toEqual({
			ok: false,
			invalid: [
				{ key: 'MICROSOFT_CLIENT_PRIVATE_KEY', problem: 'Not the certificate’s private key' }
			]
		});
		expect(JSON.stringify(mismatched)).not.toContain(getKeyCanary(otherKey));
		expect(both).toEqual({
			ok: false,
			invalid: [
				{
					key: 'MICROSOFT_CLIENT_SECRET',
					problem: 'Both a client secret and a certificate: set one'
				}
			]
		});
	});
});
