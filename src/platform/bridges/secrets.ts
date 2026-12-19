import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import type { Sealed, SecretBox } from '../../infra/crypto.js';
import type { BridgeRow } from './store.js';

// What the platform generates for each bridge and keeps sealed with its key: the tokens of the
// bridge's two registrations, the double-puppeting registration's unused hs_token, so that it
// renders the same each time, the key that seals the links' refresh tokens, and the password of
// the bridge's database role.
const bridgeSecretsSchema = z.object({
	asToken: z.string(),
	hsToken: z.string(),
	doublePuppetToken: z.string(),
	doublePuppetHsToken: z.string(),
	tokenEncryptionKey: z.string(),
	databasePassword: z.string()
});

export type BridgeSecrets = z.infer<typeof bridgeSecretsSchema>;

export function makeBridgeSecrets(): BridgeSecrets {
	return {
		asToken: makeHexToken(),
		hsToken: makeHexToken(),
		doublePuppetToken: makeHexToken(),
		doublePuppetHsToken: makeHexToken(),
		tokenEncryptionKey: randomBytes(32).toString('base64'),
		databasePassword: makeHexToken()
	};
}

// The secrets open only for the bridge they were sealed for.
export function sealBridgeSecrets(
	box: SecretBox,
	bridgeId: string,
	secrets: BridgeSecrets
): Sealed {
	return box.seal(JSON.stringify(secrets), makeContext(bridgeId));
}

export function openBridgeSecrets(
	box: SecretBox,
	bridgeId: string,
	sealed: Sealed
): BridgeSecrets | null {
	const opened = box.open(sealed, makeContext(bridgeId));
	if (opened === null) return null;
	const parsed = bridgeSecretsSchema.safeParse(JSON.parse(opened));
	return parsed.success ? parsed.data : null;
}

// The secrets of a bridge the platform recorded, which only the platform's key opens.
export function openSecrets(
	deps: { readonly secretBox: SecretBox },
	bridge: Pick<BridgeRow, 'id' | 'secrets' | 'secretsKeyId'>
): BridgeSecrets {
	const secrets = openBridgeSecrets(deps.secretBox, bridge.id, {
		ciphertext: bridge.secrets,
		keyId: bridge.secretsKeyId
	});
	if (secrets === null) throw new Error("The platform's key does not open the bridge's secrets");
	return secrets;
}

// 256 random bits in hex: a value the registrations, Postgres and a URL all take as it is.
function makeHexToken(): string {
	return randomBytes(32).toString('hex');
}

function makeContext(bridgeId: string): string {
	return `platform-bridge-secrets:${bridgeId}`;
}
