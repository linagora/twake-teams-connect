import { createHash } from 'node:crypto';

// One correlation id follows each message across the bridge, in every log line from the
// notification or the event that brought it in to the call that delivered it.

// A Matrix message's is its event id.
export function makeMatrixCorrelationId(eventId: string): string {
	return eventId;
}

// A Teams message's is made of its chat and its id, so that each notification of the message
// carries the same one, and logs never hold the chat's id, which reads like an email address in a
// 1:1.
export function makeTeamsCorrelationId(chatId: string, messageId: string): string {
	return createHash('sha256').update(`${chatId}\n${messageId}`).digest('base64url');
}
