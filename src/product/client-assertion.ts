import {
	constants,
	createHash,
	randomUUID,
	sign,
	verify,
	type KeyObject,
	type X509Certificate
} from 'node:crypto';

// The value Microsoft's token endpoint takes for a client assertion in place of a client secret
// (Microsoft identity platform certificate credentials, updated 2026-12-05, read 2026-12-18).
export const CLIENT_ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

// "keep it short - 5-10 minutes after nbf at most" (same page), though Microsoft Entra places no
// restriction on it.
const ASSERTION_LIFETIME_SECONDS = 5 * 60;
// PS256 signs with RSASSA-PSS, SHA-256 and a salt as long as the hash (RFC 7518, 3.5).
const PSS_SALT_LENGTH = 32;

// An app registration's certificate credential: its certificate, whose SHA-256 thumbprint names it
// to Microsoft, and its private key, which signs the assertions.
export interface ClientCertificate {
	readonly certificate: X509Certificate;
	readonly privateKey: KeyObject;
}

// A client assertion as Microsoft asks for one: a JWT signed with PS256 whose header names the
// certificate by the base64url SHA-256 thumbprint of its DER encoding, `x5t#S256`, for the token
// endpoint the request goes to, `aud`, issued for and by the app, `iss` and `sub` its client id,
// with an id of its own, `jti`, valid from now for five minutes (same page).
export function makeClientAssertion(
	clientId: string,
	credential: ClientCertificate,
	tokenEndpoint: string,
	now: number = Date.now()
): string {
	const issuedAt = Math.floor(now / 1_000);
	const signingInput = [
		encodePart({
			alg: 'PS256',
			typ: 'JWT',
			'x5t#S256': makeCertificateThumbprint(credential.certificate)
		}),
		encodePart({
			aud: tokenEndpoint,
			iss: clientId,
			sub: clientId,
			jti: randomUUID(),
			nbf: issuedAt,
			iat: issuedAt,
			exp: issuedAt + ASSERTION_LIFETIME_SECONDS
		})
	].join('.');
	const signature = sign('sha256', Buffer.from(signingInput), {
		key: credential.privateKey,
		padding: constants.RSA_PKCS1_PSS_PADDING,
		saltLength: PSS_SALT_LENGTH
	});
	return `${signingInput}.${signature.toString('base64url')}`;
}

function makeCertificateThumbprint(certificate: X509Certificate): string {
	return createHash('sha256').update(certificate.raw).digest('base64url');
}

export interface ExpectedAssertion {
	readonly clientId: string;
	readonly certificate: X509Certificate;
	readonly isTokenEndpoint: (audience: string) => boolean;
}

// What Microsoft's token endpoint checks of an assertion, as the simulator plays it: the
// certificate it knows signed it with PS256 and names it, for the app and a token endpoint of its,
// valid now.
export function isValidClientAssertion(
	assertion: string,
	expected: ExpectedAssertion,
	now: number = Date.now()
): boolean {
	const [header, claims, signature] = assertion.split('.');
	if (header === undefined || claims === undefined || signature === undefined) return false;
	const decodedHeader = decodePart(header);
	const decodedClaims = decodePart(claims);
	if (decodedHeader === null || decodedClaims === null) return false;
	const isSigned = isSignedBy(expected.certificate, `${header}.${claims}`, signature);
	const { aud, iss, sub, nbf, exp } = decodedClaims;
	const seconds = now / 1_000;
	return (
		isSigned &&
		decodedHeader['alg'] === 'PS256' &&
		decodedHeader['x5t#S256'] === makeCertificateThumbprint(expected.certificate) &&
		iss === expected.clientId &&
		sub === expected.clientId &&
		typeof aud === 'string' &&
		expected.isTokenEndpoint(aud) &&
		typeof nbf === 'number' &&
		typeof exp === 'number' &&
		nbf <= seconds &&
		seconds < exp
	);
}

// A signature of another key, or of no key at all, is simply not this certificate's.
function isSignedBy(
	certificate: X509Certificate,
	signingInput: string,
	signature: string
): boolean {
	try {
		return verify(
			'sha256',
			Buffer.from(signingInput),
			{
				key: certificate.publicKey,
				padding: constants.RSA_PKCS1_PSS_PADDING,
				saltLength: PSS_SALT_LENGTH
			},
			Buffer.from(signature, 'base64url')
		);
	} catch {
		return false;
	}
}

function encodePart(value: object): string {
	return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodePart(part: string): Readonly<Record<string, unknown>> | null {
	try {
		const value: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
		return isRecord(value) ? value : null;
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
