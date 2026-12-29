import type { SecretBox } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { openBridgeSecrets, sealBridgeSecrets } from './secrets.js';
import { listBridgesSealedOtherwise, saveSealedSecrets } from './store.js';

// Seals again, under the platform's key, the secrets of each bridge that the key before it sealed
// (#551). It runs before any bridge starts, one bridge after the other, so that a platform stopped
// amid them goes on at its next start. The secrets themselves stay the same: neither a bridge's
// registrations nor its links change.
export async function changeSealingKey(
	database: DatabaseHandle,
	{ previous, current }: { readonly previous: SecretBox; readonly current: SecretBox },
	logger: Logger
): Promise<void> {
	let left = 0;
	for (const bridge of await listBridgesSealedOtherwise(database, current.keyId)) {
		const ids = { bridge: bridge.id, organization: bridge.organizationId };
		const secrets = openBridgeSecrets(previous, bridge.id, {
			ciphertext: bridge.secrets,
			keyId: bridge.secretsKeyId
		});
		if (secrets === null) {
			left += 1;
			logger.error(ids, "neither key opens the bridge's secrets");
			continue;
		}
		await saveSealedSecrets(database, bridge.id, sealBridgeSecrets(current, bridge.id, secrets));
		logger.info(ids, "bridge's secrets sealed under the new key");
	}
	if (left === 0) logger.info('the previous key seals no bridge any more');
}
