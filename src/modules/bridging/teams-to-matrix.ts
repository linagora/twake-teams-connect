import { createHash } from 'node:crypto';
import { and, eq, or, sql } from 'drizzle-orm';

import type {
	HomeserverFailure,
	HomeserverGateway,
	HomeserverIdResult
} from '../../homeserver/gateway.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import type {
	AdapterFailure,
	ChatMember,
	ChatMembers,
	TeamsMessage,
	TeamsUser
} from '../../product/port.js';
import { refreshLinkAccess, type FreshAccess, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import type { GhostDirectory } from './ghosts.js';
import { messageMappings, portalRooms } from './schema.js';
import { computePlainText } from './text.js';

export const NOTIFICATION_OUTCOMES = [
	'relayed',
	'duplicate',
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
}

// The message a notification named.
export interface NotifiedMessage {
	readonly linkId: string;
	readonly changeType: string;
	readonly chatId: string;
	readonly messageId: string;
}

// The ids that map a relayed Teams message to the Matrix event it became.
export type RelayedMessage = typeof messageMappings.$inferInsert;

// What became of a notified message; a postponed one may pass on a later attempt.
export type Handling =
	| {
			readonly kind: 'handled';
			readonly outcome: NotificationOutcome;
			readonly relayed: RelayedMessage | null;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly reason: string; readonly ids: LogIds };

// The access of each link, refreshed once per pass of the inbox worker.
export type AccessCache = Map<string, FreshAccess>;

type LinkRow = typeof links.$inferSelect;

type Decision =
	| { readonly kind: 'skip'; readonly outcome: NotificationOutcome }
	| { readonly kind: 'relay'; readonly sender: ChatMember; readonly recipient: LinkRow };

// Relays a message a Teams user without a link wrote in a 1:1 with a linked internal user: the
// ghost of the Teams user creates the portal room once, as a direct chat with the internal user,
// and posts the message there as plain text. The bridge reads only what the notification names,
// with the access of the link whose subscription sent it.
export async function bridgeNotifiedMessage(
	deps: TeamsToMatrixDeps,
	notified: NotifiedMessage,
	accesses: AccessCache
): Promise<Handling> {
	const ids: LogIds = { linkId: notified.linkId, messageId: notified.messageId };
	// Edits and deletions wait for #11.
	if (notified.changeType !== 'created') return makeHandled('unsupported', ids);
	if (await isMapped(deps, notified)) return makeHandled('duplicate', ids);
	const fresh = await fetchAccess(deps, notified.linkId, accesses, ids);
	if (fresh.kind === 'ended') return makeHandled('link_ended', ids);
	if (fresh.kind === 'failed') return makePostponed(`refresh ${fresh.failure}`, ids);
	const read = await deps.adapter.readMessage(fresh.access, notified.chatId, notified.messageId);
	if (!read.ok) return handleReadFailure(read.failure, 'read', ids);
	const message = read.value;
	if (message.isSystemEvent) return makeHandled('system_event', ids);
	const listed = await deps.adapter.listMembers(fresh.access, notified.chatId);
	if (!listed.ok) return handleReadFailure(listed.failure, 'members', ids);
	const decision = await decide(deps, message, listed.value);
	if (decision.kind === 'skip') return makeHandled(decision.outcome, ids);
	// A message with nothing a text message can carry, such as a picture alone, waits for a later
	// lot.
	const text = computePlainText(message.body);
	if (text === '') return makeHandled('unsupported', ids);
	return relay(deps, notified, text, decision, ids);
}

// Stores the mapping of a relayed message in the transaction that stores its inbox entry's state:
// a notification handled again, or repeated by Graph, then finds the message mapped.
export async function saveMessageMapping(
	tx: DatabaseTransaction,
	relayed: RelayedMessage
): Promise<void> {
	await tx.insert(messageMappings).values(relayed).onConflictDoNothing();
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
		linked.some((link) => isSameAccount(link, member));
	const unlinked = chat.members.filter((member) => !isLinked(member));
	const [recipient] = linked;
	if (recipient === undefined || unlinked.length === 0)
		return { kind: 'skip', outcome: 'not_bridged' };
	if (chat.chatType !== 'oneOnOne') return { kind: 'skip', outcome: 'unsupported' };
	const { sender } = message;
	const member =
		sender === null
			? null
			: (unlinked.find((candidate) => isSameAccount(candidate, sender)) ?? null);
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
	const ghost = await deps.ghosts.ensureGhost(sender.teamsUserId, sender.displayName);
	if (!ghost.ok) return handleHomeserverFailure(ghost.failure, 'ghost', ids);
	const room = await ensurePortalRoom(deps, notified.chatId, ghost.ghostUserId, recipient);
	if (!room.ok) return handleHomeserverFailure(room.failure, 'room', ids);
	const roomIds = { ...ids, roomId: room.value };
	const sent = await deps.gateway.sendText(
		ghost.ghostUserId,
		room.value,
		text,
		makeMatrixTransactionId(notified)
	);
	if (!sent.ok) return handleHomeserverFailure(sent.failure, 'send', roomIds);
	return {
		kind: 'handled',
		outcome: 'relayed',
		relayed: {
			teamsChatId: notified.chatId,
			teamsMessageId: notified.messageId,
			eventId: sent.value
		},
		ids: { ...roomIds, eventId: sent.value }
	};
}

// The portal room is recorded as soon as the homeserver created it. A stop between the two leaves
// an empty room behind, and the next attempt creates another: accepted for the proof of concept.
async function ensurePortalRoom(
	deps: TeamsToMatrixDeps,
	chatId: string,
	ghostUserId: string,
	recipient: LinkRow
): Promise<HomeserverIdResult> {
	const { db } = deps.database;
	const [existing] = await db
		.select({ roomId: portalRooms.roomId })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, chatId));
	if (existing !== undefined) return { ok: true, value: existing.roomId };
	const created = await deps.gateway.createDirectRoom(ghostUserId, recipient.matrixUserId);
	if (created.ok) {
		await db
			.insert(portalRooms)
			.values({ teamsChatId: chatId, roomId: created.value, chatType: 'oneOnOne' });
	}
	return created;
}

async function isMapped(deps: TeamsToMatrixDeps, notified: NotifiedMessage): Promise<boolean> {
	const mapped = await deps.database.db
		.select({ eventId: messageMappings.eventId })
		.from(messageMappings)
		.where(
			and(
				eq(messageMappings.teamsChatId, notified.chatId),
				eq(messageMappings.teamsMessageId, notified.messageId)
			)
		);
	return mapped.length > 0;
}

async function fetchAccess(
	deps: TeamsToMatrixDeps,
	linkId: string,
	accesses: AccessCache,
	ids: LogIds
): Promise<FreshAccess> {
	const cached = accesses.get(linkId);
	if (cached !== undefined) return cached;
	const fresh = await refreshLinkAccess(deps, linkId, ids);
	accesses.set(linkId, fresh);
	return fresh;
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

// Tenant and Entra object ids are GUIDs, whatever their case.
function isSameAccount(one: TeamsUser, other: TeamsUser): boolean {
	return (
		one.tenantId.toLowerCase() === other.tenantId.toLowerCase() &&
		one.teamsUserId.toLowerCase() === other.teamsUserId.toLowerCase()
	);
}

// The same Teams message always gets the same transaction id: a send the bridge repeats after a
// stop then gets the event the homeserver already made (architecture.md).
function makeMatrixTransactionId(notified: NotifiedMessage): string {
	return createHash('sha256')
		.update(`${notified.chatId}\n${notified.messageId}`)
		.digest('base64url');
}

function handleReadFailure(failure: AdapterFailure, step: string, ids: LogIds): Handling {
	switch (failure) {
		case 'NOT_FOUND':
			return makeHandled('not_found', ids);
		case 'UNSUPPORTED':
			return makeHandled('unsupported', ids);
		case 'REFUSED':
			return makePostponed(`${step} ${failure}`, ids);
	}
}

function handleHomeserverFailure(failure: HomeserverFailure, step: string, ids: LogIds): Handling {
	const failureIds = {
		...ids,
		status: failure.status ?? 'none',
		errcode: failure.errcode ?? 'none'
	};
	return failure.kind === 'transient'
		? makePostponed(`${step} failed`, failureIds)
		: makeHandled('failed', failureIds);
}

function makeHandled(outcome: NotificationOutcome, ids: LogIds): Handling {
	return { kind: 'handled', outcome, relayed: null, ids };
}

function makePostponed(reason: string, ids: LogIds): Handling {
	return { kind: 'postponed', reason, ids };
}
