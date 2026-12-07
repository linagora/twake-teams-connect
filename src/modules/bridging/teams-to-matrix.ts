import { and, eq, or, sql } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import {
	isSameTeamsUser,
	type ChatMember,
	type ChatMembers,
	type TeamsMessage,
	type TeamsUser
} from '../../product/port.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen } from '../people-seen/people.js';
import { makeTeamsCorrelationId } from './correlation.js';
import type { BridgeBotRooms } from './bot-rooms.js';
import type { GhostDirectory } from './ghosts.js';
import { findMappedDirection, type MappedMessage } from './message-map.js';
import { ensurePortalRoom } from './portal-room.js';
import {
	countRateLimited,
	makeFailedCall,
	type FailedCall,
	type TemporaryFailure
} from './retry.js';
import { computePlainText } from './text.js';

export const NOTIFICATION_OUTCOMES = [
	'relayed',
	'duplicate',
	'own_send',
	'system_event',
	'not_bridged',
	'unsupported',
	'not_found',
	'link_ended',
	'failed'
] as const;

export type NotificationOutcome = (typeof NOTIFICATION_OUTCOMES)[number];

export interface TeamsToMatrixDeps extends LinkAccessDeps {
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly botRooms: BridgeBotRooms;
}

// The message a notification named.
export interface NotifiedMessage {
	readonly linkId: string;
	readonly changeType: string;
	readonly chatId: string;
	readonly messageId: string;
}

// What became of a notified message; a postponed one may pass on a later attempt.
export type Handling =
	| {
			readonly kind: 'handled';
			readonly outcome: NotificationOutcome;
			readonly relayed: MappedMessage | null;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

type LinkRow = typeof links.$inferSelect;

type Decision =
	| { readonly kind: 'skip'; readonly outcome: NotificationOutcome }
	| { readonly kind: 'relay'; readonly sender: ChatMember; readonly recipient: LinkRow };

// Relays a message a Teams user without a link wrote in a 1:1 with a linked internal user: the
// ghost of the Teams user creates the portal room once, as a direct chat with the internal user,
// carries the Teams user's name there, and posts the message as plain text. The bridge reads only
// what the notification names, with the access of the link whose subscription sent it.
export async function bridgeNotifiedMessage(
	deps: TeamsToMatrixDeps,
	notified: NotifiedMessage,
	accesses: AccessCache
): Promise<Handling> {
	const ids: LogIds = { linkId: notified.linkId, messageId: notified.messageId };
	// Edits and deletions wait for #11.
	if (notified.changeType !== 'created') return makeHandled('unsupported', ids);
	const mapped = await findMappedDirection(deps.database, notified.chatId, notified.messageId);
	if (mapped !== null) {
		return makeHandled(mapped === 'matrix_to_teams' ? 'own_send' : 'duplicate', ids);
	}
	const fresh = await fetchCachedAccess(deps, notified.linkId, accesses, ids);
	if (fresh.kind === 'ended') return makeHandled('link_ended', ids);
	if (fresh.kind === 'failed') {
		return handleTeamsFailure(makeFailedCall('refreshAccess', fresh), 'refresh', ids);
	}
	const read = await deps.adapter.readMessage(fresh.access, notified.chatId, notified.messageId);
	if (!read.ok) {
		const call = makeFailedCall('readMessage', read);
		countRateLimited(deps.metrics, call);
		return handleTeamsFailure(call, 'read', ids);
	}
	const message = read.value;
	if (message.isSystemEvent) return makeHandled('system_event', ids);
	const listed = await fetchMembersAndSavePeopleSeen(
		deps,
		notified.linkId,
		fresh.access,
		notified.chatId
	);
	if (!listed.ok) {
		const call = makeFailedCall('listMembers', listed);
		countRateLimited(deps.metrics, call);
		return handleTeamsFailure(call, 'members', ids);
	}
	const decision = await decide(deps, message, listed.value);
	if (decision.kind === 'skip') return makeHandled(decision.outcome, ids);
	// A message with nothing a text message can carry, such as a picture alone, waits for a later
	// lot.
	const text = computePlainText(message.body);
	if (text === '') return makeHandled('unsupported', ids);
	return relay(deps, notified, text, decision, ids);
}

// A chat is bridged when it has at least one linked internal user and at least one member without
// a link. Group chats wait for #14, and messages a linked user writes in Teams for #7.
async function decide(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	chat: ChatMembers
): Promise<Decision> {
	const linked = await fetchMemberLinks(deps, chat.members);
	const isLinked = (member: TeamsUser): boolean =>
		linked.some((link) => isSameTeamsUser(link, member));
	const unlinked = chat.members.filter((member) => !isLinked(member));
	const [recipient] = linked;
	if (recipient === undefined || unlinked.length === 0)
		return { kind: 'skip', outcome: 'not_bridged' };
	if (chat.chatType !== 'oneOnOne') return { kind: 'skip', outcome: 'unsupported' };
	const { sender } = message;
	const member =
		sender === null
			? null
			: (unlinked.find((candidate) => isSameTeamsUser(candidate, sender)) ?? null);
	if (member === null) return { kind: 'skip', outcome: 'unsupported' };
	return { kind: 'relay', sender: member, recipient };
}

async function relay(
	deps: TeamsToMatrixDeps,
	notified: NotifiedMessage,
	text: string,
	decision: Extract<Decision, { kind: 'relay' }>,
	ids: LogIds
): Promise<Handling> {
	const { sender, recipient } = decision;
	const room = await ensurePortalRoom(deps, notified.chatId, sender, recipient.matrixUserId, ids);
	if (!room.ok) return handleHomeserverFailure(room.failure, room.step, ids);
	const roomIds = { ...ids, roomId: room.roomId };
	// The same Teams message always gets the same transaction id, its correlation id: a send the
	// bridge repeats after a stop then gets the event the homeserver already made (architecture.md).
	const transactionId = makeTeamsCorrelationId(notified.chatId, notified.messageId);
	const sent = await deps.gateway.sendText(room.ghost.userId, room.roomId, text, transactionId);
	if (!sent.ok) return handleHomeserverFailure(sent.failure, 'send', roomIds);
	return {
		kind: 'handled',
		outcome: 'relayed',
		relayed: {
			teamsChatId: notified.chatId,
			teamsMessageId: notified.messageId,
			eventId: sent.value,
			direction: 'teams_to_matrix'
		},
		ids: { ...roomIds, eventId: sent.value }
	};
}

// The links of the chat's members, checked on every message.
async function fetchMemberLinks(
	deps: TeamsToMatrixDeps,
	members: readonly ChatMember[]
): Promise<LinkRow[]> {
	if (members.length === 0) return [];
	return deps.database.db
		.select()
		.from(links)
		.where(
			or(
				...members.map((member) =>
					and(
						eq(links.tenantId, member.tenantId),
						eq(sql`lower(${links.teamsUserId})`, member.teamsUserId.toLowerCase())
					)
				)
			)
		);
}

// A call Teams throttled, or that may pass later, waits for its next attempt (#9). One Teams refused
// would meet the same refusal again (port.ts): the notification fails at once, as a send's link
// Teams refused is passed over.
function handleTeamsFailure(call: FailedCall, step: string, ids: LogIds): Handling {
	const reason = `${step} ${call.failure}`;
	switch (call.failure) {
		case 'NOT_FOUND':
			return makeHandled('not_found', ids);
		case 'UNSUPPORTED':
			return makeHandled('unsupported', ids);
		case 'REFUSED':
		case 'UNKNOWN':
			return makeHandled('failed', { ...ids, reason });
		case 'RATE_LIMITED':
		case 'TRANSIENT':
			return makePostponed({ reason, call }, ids);
	}
}

function handleHomeserverFailure(failure: HomeserverFailure, step: string, ids: LogIds): Handling {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? makePostponed({ reason: `${step} failed`, call: null }, failureIds)
		: makeHandled('failed', failureIds);
}

function makeHandled(outcome: NotificationOutcome, ids: LogIds): Handling {
	return { kind: 'handled', outcome, relayed: null, ids };
}

function makePostponed(cause: TemporaryFailure, ids: LogIds): Handling {
	return { kind: 'postponed', cause, ids };
}
