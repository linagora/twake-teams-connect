import { withAdvisoryLock, type DatabaseHandle } from '../../infra/db.js';

// Sends, inbox entries and chat requests on one Teams chat take turns under its lock, across the
// bridge's processes: a send holds it until its message is mapped, so the inbox worker, which
// checks the message map under it, never meets a message the bridge sent before mapping it; and
// one portal room opens for the chat, whichever of the inbox and the chat command comes first.
// Returns what the work returns.
export async function withChatLock<T>(
	database: DatabaseHandle,
	chatId: string,
	work: () => Promise<T>
): Promise<T> {
	return withAdvisoryLock(database.sql, `twake-teams-connect:chat:${chatId}`, work);
}
