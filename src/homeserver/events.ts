import { z } from 'zod';

const transactionSchema = z.object({ events: z.array(z.unknown()) });

export const roomEventSchema = z.object({
	type: z.string(),
	room_id: z.string(),
	event_id: z.string(),
	sender: z.string(),
	state_key: z.string().optional(),
	content: z.record(z.string(), z.unknown())
});

export type RoomEvent = z.infer<typeof roomEventSchema>;

// What a room event carries, whoever sent it.
export type EventContent = Pick<RoomEvent, 'type' | 'content'>;

export interface RoomEventIds {
	readonly roomId: string;
	readonly eventId: string;
	readonly sender: string;
}

export interface InviteEvent extends RoomEventIds {
	readonly kind: 'invite';
	readonly invitee: string;
	readonly isDirect: boolean;
}

// The body of a text message or an emote, which lives in memory only: it is never stored or logged.
export interface MessageText {
	readonly kind: 'text' | 'emote';
	readonly text: string;
}

export interface TextEvent extends RoomEventIds {
	readonly kind: 'text';
	readonly text: string;
}

export interface EmoteEvent extends RoomEventIds {
	readonly kind: 'emote';
	readonly text: string;
}

export type InboundEvent = InviteEvent | TextEvent | EmoteEvent;

export interface ParsedTransaction {
	readonly events: readonly InboundEvent[];
	readonly ignored: number;
}

// Reads the events the bridge acts on; any other event, or a malformed one, is counted and left.
export function parseTransaction(body: unknown): ParsedTransaction | null {
	const transaction = transactionSchema.safeParse(body);
	if (!transaction.success) return null;
	const events: InboundEvent[] = [];
	for (const raw of transaction.data.events) {
		const event = roomEventSchema.safeParse(raw);
		const inbound = event.success ? toInboundEvent(event.data) : null;
		if (inbound !== null) events.push(inbound);
	}
	return { events, ignored: transaction.data.events.length - events.length };
}

function toInboundEvent(event: RoomEvent): InboundEvent | null {
	const ids: RoomEventIds = {
		roomId: event.room_id,
		eventId: event.event_id,
		sender: event.sender
	};
	if (
		event.type === 'm.room.member' &&
		event.state_key !== undefined &&
		event.content['membership'] === 'invite'
	) {
		return {
			kind: 'invite',
			...ids,
			invitee: event.state_key,
			isDirect: event.content['is_direct'] === true
		};
	}
	const message = findMessageText(event);
	return message === null ? null : { ...ids, ...message };
}

// A text message or an emote, other than an edit. An edit is a message whose body is a fallback
// for clients that do not apply it, marked by an m.replace relation (Matrix specification, Event
// replacements, matrix-org/matrix-spec f7fb1a6, read 2026-12-06): edits wait for #11.
export function findMessageText(event: EventContent): MessageText | null {
	const { content } = event;
	const body = content['body'];
	const kind = findMessageKind(content['msgtype']);
	if (event.type !== 'm.room.message' || kind === null) return null;
	if (typeof body !== 'string' || isEdit(content)) return null;
	return { kind, text: body };
}

function findMessageKind(msgtype: unknown): MessageText['kind'] | null {
	if (msgtype === 'm.text') return 'text';
	if (msgtype === 'm.emote') return 'emote';
	return null;
}

function isEdit(content: Readonly<Record<string, unknown>>): boolean {
	const relation = content['m.relates_to'];
	return (
		typeof relation === 'object' &&
		relation !== null &&
		'rel_type' in relation &&
		relation.rel_type === 'm.replace'
	);
}
