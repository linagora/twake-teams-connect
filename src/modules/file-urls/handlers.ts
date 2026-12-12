import { and, eq } from 'drizzle-orm';

import type { EventHandler } from '../../homeserver/transactions.js';
import type { Logger } from '../../infra/logger.js';
import { fileUrls } from './schema.js';

// Ends the file URL of an event once its redaction comes, in the transaction that applies its
// homeserver transaction: the URL then answers as an unknown one. The homeserver takes the
// redaction of an event from its sender, or from a member whose power level reaches the room's
// redact level ("If the user's power level is also greater than or equal to the `redact` power
// level of the room, the user may redact events sent by other users", Redact an event,
// matrix-org/matrix-spec a083d4e, read 2026-12-12), or from an admin of the sender's server. The
// Teams message stays: a deletion from Twake Chat does not reach Teams, and the end of a link ends
// no URL.
export function makeFileUrlHandler(logger: Logger): EventHandler {
	return async (tx, event, afterCommit, transactionId) => {
		if (event.kind !== 'redaction') return;
		const [ended] = await tx
			.delete(fileUrls)
			.where(and(eq(fileUrls.eventId, event.redacts), eq(fileUrls.roomId, event.roomId)))
			.returning({ id: fileUrls.id });
		if (ended === undefined) return;
		const ids = {
			transactionId,
			eventId: event.redacts,
			roomId: event.roomId,
			fileUrlId: ended.id
		};
		afterCommit(async () => {
			logger.info(ids, 'file URL ended');
		});
	};
}
