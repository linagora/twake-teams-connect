import { reportError, type LogIds } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';

// Microsoft rejected the bridge's own client credentials, which every link's refresh and sign-in
// need. Its report keeps the type and drops the message, as every report does: the type names it.
export class BridgeCredentialsRejectedError extends Error {
	override readonly name = 'BridgeCredentialsRejectedError';
}

// Raises an alert, unlike a broken link: only the bridge admin can mend the credentials.
export function reportBridgeCredentialsRejected(logger: Logger, ids: LogIds): void {
	reportError(logger, new BridgeCredentialsRejectedError(), ids, 'bridge credentials rejected');
}
