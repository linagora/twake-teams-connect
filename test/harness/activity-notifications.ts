import { randomUUID } from 'node:crypto';

import type { LogGuard } from './log-guard.js';
import { TestMatrixUser } from './matrix-user.js';
import type { TestHomeserver } from './notification-service.js';
import { registerColleague } from './pairing.js';
import { makePush } from './push-gateway.js';

// An internal user who writes to the Teams colleague, and the name the homeserver gives them.
export interface Writer {
	readonly writer: TestMatrixUser;
	readonly writerName: string;
}

// A 1:1 between a Teams colleague and an internal user, which the Teams colleague joined.
export interface DirectChat extends Writer {
	readonly colleague: TestMatrixUser;
	readonly teamsUserId: string;
	readonly roomId: string;
}

// A new message, as a push tells of one.
export interface NewMessage {
	readonly eventId: string;
	readonly roomId: string;
	readonly senderName: string;
	readonly body: string;
}

// The homeserver refuses display name changes, as Twake's platform does, and names each user by
// their localpart: an internal user's holds a canary, so that no log line may hold their name.
export async function registerWriter(
	homeserver: TestHomeserver,
	logGuard: LogGuard,
	localpart: string
): Promise<Writer> {
	const writer = await TestMatrixUser.registerAs(
		homeserver.url,
		`${localpart}.${logGuard.makeCanary()}`
	);
	const writerName = await writer.fetchDisplayName(writer.userId);
	if (writerName === null) throw new Error('The homeserver gave the writer no display name');
	return { writer, writerName };
}

// The chat opens before the Teams colleague pairs, so that the homeserver pushes none of its
// opening. No log line may name the Teams colleague either.
export async function openDirectChat(
	homeserver: TestHomeserver,
	logGuard: LogGuard
): Promise<DirectChat> {
	const { session: colleague, teamsUserId } = await registerColleague(homeserver, logGuard);
	const { writer, writerName } = await registerWriter(homeserver, logGuard, 'paul.martin');
	const roomId = await writer.createDirectChat(colleague.userId);
	await colleague.joinRoom(roomId);
	return { colleague, teamsUserId, writer, writerName, roomId };
}

// No log line may hold its writer's name or its text.
export function makeNewMessage(logGuard: LogGuard): NewMessage {
	const id = randomUUID();
	return {
		eventId: `$${id}`,
		roomId: `!${id}:twake.test`,
		senderName: `Paul Martin ${logGuard.makeCanary()}`,
		body: logGuard.makeCanary()
	};
}

// The push Synapse makes by default for an event of the new message's writer and room, of that type
// and content, with the fields it adds for a member event (Synapse v1.160.0's HTTP pusher, read
// 2026-12-17).
export function makeEventPush(
	pushkey: string,
	message: NewMessage,
	type: string,
	content: object,
	memberFields: object = {}
): object {
	return makePush(pushkey, {
		id: message.eventId,
		event_id: message.eventId,
		room_id: message.roomId,
		type,
		sender: '@paul.martin:twake.test',
		prio: 'high',
		counts: { unread: 1 },
		...memberFields,
		content,
		sender_display_name: message.senderName
	});
}

export function makeMessagePush(pushkey: string, message: NewMessage): object {
	return makeEventPush(pushkey, message, 'm.room.message', {
		msgtype: 'm.text',
		body: message.body
	});
}
