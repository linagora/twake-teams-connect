import { findMessageText } from './events.js';
import type { HomeserverGateway, HomeserverResult } from './gateway.js';

// The text of a message, as its writer first sent it, read as the bridge bot in a room it is in: null
// for an event that holds none any more, as a message deleted since, or that the homeserver refuses
// for good. The bridge keeps no message body, and reads one again when it needs it.
export async function fetchMessageText(
	gateway: Pick<HomeserverGateway, 'fetchEvent'>,
	roomId: string,
	eventId: string
): Promise<HomeserverResult<string | null>> {
	const read = await gateway.fetchEvent(null, roomId, eventId);
	if (read.ok) return { ok: true, value: findMessageText(read.value)?.text ?? null };
	return read.failure.kind === 'transient' ? read : { ok: true, value: null };
}
