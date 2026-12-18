import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
	timingSafeEqual
} from 'node:crypto';

const IV_BYTES = 12;
const TAG_BYTES = 16;

export interface Sealed {
	readonly ciphertext: string;
	readonly keyId: string;
}

// AES-256-GCM under the token encryption key. The context, what the secret is and whose, is
// authenticated with it, so that a sealed value opens only where it was sealed.
export interface SecretBox {
	readonly keyId: string;
	seal(plaintext: string, context: string): Sealed;
	open(sealed: Sealed, context: string): string | null;
}

export function makeSecretBox(key: Buffer): SecretBox {
	// The key's id is a fingerprint, so that a value sealed under another key is known as such.
	const keyId = createHash('sha256').update(key).digest('hex').slice(0, 16);
	return {
		keyId,
		seal: (plaintext, context) => {
			const iv = randomBytes(IV_BYTES);
			const cipher = createCipheriv('aes-256-gcm', key, iv);
			cipher.setAAD(Buffer.from(context, 'utf8'));
			const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
			const ciphertext = Buffer.concat([iv, encrypted, cipher.getAuthTag()]).toString('base64');
			return { ciphertext, keyId };
		},
		open: (sealed, context) => {
			const bytes = Buffer.from(sealed.ciphertext, 'base64');
			if (sealed.keyId !== keyId || bytes.length < IV_BYTES + TAG_BYTES) return null;
			try {
				const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, IV_BYTES));
				decipher.setAAD(Buffer.from(context, 'utf8'));
				decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
				const body = bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES);
				return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
			} catch {
				return null;
			}
		}
	};
}

// An unguessable token for a URL or a state: 256 random bits.
export function makeRandomToken(): string {
	return randomBytes(32).toString('base64url');
}

// What the database keeps of a token: whoever reads it cannot rebuild the token.
export function hashToken(token: string): string {
	return createHash('sha256').update(token, 'utf8').digest('base64url');
}

// Compares a secret given in a request with the expected one in a time that does not depend on
// where they differ, through digests of the same length.
export function isSameSecret(given: string, expected: string): boolean {
	const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest();
	return timingSafeEqual(digest(given), digest(expected));
}
