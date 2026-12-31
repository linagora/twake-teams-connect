import { and, count, isNull, ne } from 'drizzle-orm';

import type { SecretBox } from '../../infra/crypto.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { Logger } from '../../infra/logger.js';
import { links } from './schema.js';

export interface TokenKeyDeps {
	readonly database: DatabaseHandle;
	readonly secretBox: Pick<SecretBox, 'keyId'>;
	readonly logger: Logger;
}

// Some links hold a refresh token that another key sealed.
export class LinksSealedOtherwiseError extends Error {
	override readonly name = 'LinksSealedOtherwiseError';

	constructor() {
		super('TOKEN_ENCRYPTION_KEY is not the key that sealed the links');
	}
}

// At the bridge's start, before anything reads a link: the bridge does not run with another key than
// the one that sealed its links' refresh tokens. None would open, each link would look active and
// relay nothing, and the links made meanwhile would be sealed under the wrong key. The bridge admin
// gives the right one back, and no internal user has to sign in again. A broken link asks nothing of
// its token, which its user's next sign-in replaces.
export async function ensureKeyOpensLinks(deps: TokenKeyDeps): Promise<void> {
	const [sealedOtherwise] = await deps.database.db
		.select({ links: count() })
		.from(links)
		.where(and(isNull(links.brokenAt), ne(links.keyId, deps.secretBox.keyId)));
	const found = sealedOtherwise?.links ?? 0;
	if (found === 0) return;
	deps.logger.error({ links: found }, 'links sealed under another key than TOKEN_ENCRYPTION_KEY');
	throw new LinksSealedOtherwiseError();
}
