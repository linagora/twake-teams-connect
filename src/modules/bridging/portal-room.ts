import { and, eq, isNull } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverCallResult,
	type HomeserverFailure,
	type HomeserverGateway,
	type HomeserverIdResult,
	type HomeserverResult,
	type RoomMembership
} from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { Language } from '../../i18n/languages.js';
import type { Database, DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import { renderNotice } from '../../notices.js';
import type { ChatMember, ChatType } from '../../product/port.js';
import { links } from '../link/schema.js';
import { memberChanges } from '../member-changes/schema.js';
import type { BridgeBotRooms } from './bot-rooms.js';
import type { Ghost, GhostDirectory } from './ghosts.js';
import { ensureLicensedRoomPointed, type GuestAccountRoomDeps } from './guest-account-rooms.js';
import type { InternalUserRooms } from './internal-user-rooms.js';
import { computeDigest } from './message-map.js';
import { portalRooms } from './schema.js';

export interface PortalRoomDeps extends GuestAccountRoomDeps {
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly botRooms: BridgeBotRooms;
	readonly internalUserRooms: InternalUserRooms;
	// What the bridge bot writes to a whole room in.
	readonly bridgeLanguage: Language;
}

// The link of the internal user a 1:1's portal room is for: their Matrix account, and the kind and
// tenant of their Teams account in the chat.
export type RoomLink = Pick<typeof links.$inferSelect, 'matrixUserId' | 'kind' | 'tenantId'>;

// How far back the history a portal room opens with goes (docs/decisions.md, 2026-12-13), and the
// chats a new link opens portal rooms for (#38).
export const HISTORY_PERIOD_MS = 30 * 24 * 60 * 60_000;

// Where the history a room opens with stands (#98): imported already, or none to import, as when
// the internal user opens the chat; pending while a message of the history opens the room, until
// the rest of it is posted.
export type HistoryState = 'imported' | 'pending';

// How the message that may open a portal room opens it: where the room's history stands, and the
// time its events carry, Teams' for a message of the history, or null for the homeserver's; and how
// the opening notice learns whether the edits and deletions made in Twake Chat cross, which only the
// room's opening notice asks, once, and not every message that finds the room open (#404).
export interface PortalRoomOpening {
	readonly historyState: HistoryState;
	readonly sentAt: Date | null;
	// Whether the tenant of the link that opens the room consented to the bridge editing and deleting
	// in Teams: false for an answer that tells nothing, so that the notice promises nothing that may
	// fail.
	readonly editsCross: () => Promise<boolean>;
}

// Where a portal room's opening stopped, which its caller logs: at the ghost, the room, the bridge
// bot's join, which the opening notice waits for, the internal user's join in their name (#7), or
// the notice.
export type PortalRoomStep = 'ghost' | 'room' | 'bot' | 'user' | 'notice';

// A failure, and the step of the portal room's opening it stopped.
export interface FailedStep {
	readonly ok: false;
	readonly step: PortalRoomStep;
	readonly failure: HomeserverFailure;
}

// A portal room the bridge found encrypted, which it relays no more (#12).
export interface EncryptedPortalRoom {
	readonly ok: false;
	readonly step: 'encrypted';
	readonly roomId: string;
}

// A portal room the ghost can post in, one found encrypted, or the step that failed.
export type EnsuredPortalRoom =
	| { readonly ok: true; readonly ghost: Ghost; readonly roomId: string }
	| FailedStep
	| EncryptedPortalRoom;

// The portal room of the Teams chat, or null when the bridge opened none.
export async function fetchPortalRoomId(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<string | null> {
	const [room] = await database.db
		.select({ roomId: portalRooms.roomId })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room?.roomId ?? null;
}

// Whether the room is a portal room the bridge opened.
export async function isPortalRoom(
	db: Database | DatabaseTransaction,
	roomId: string
): Promise<boolean> {
	const [room] = await db
		.select({ roomId: portalRooms.roomId })
		.from(portalRooms)
		.where(eq(portalRooms.roomId, roomId));
	return room !== undefined;
}

// The portal room the bridge opened for a Teams chat.
export interface PortalRoom {
	readonly roomId: string;
	readonly chatType: ChatType;
	// Whether the bridge found the room encrypted, after which it relays the room no more (#12).
	readonly isEncrypted: boolean;
	// The Teams user, lowercased, whose ghost created a 1:1's room; null for a group's room, which the
	// bridge bot created, and for a 1:1's the bridge opened before #40.
	readonly teamsUserId: string | null;
	// The tenant of that Teams user, null as well for a 1:1's the bridge opened before #591.
	readonly teamsTenantId: string | null;
	// Whether the ghost that created a 1:1's room handed it to the bridge bot, to leave it for the
	// internal user who linked (#17): the bot, which holds the room's power since, reads its events
	// and removes its members, as it does in a group's room. A ghost that comes back, when that
	// user's link ends, has the level the room gave it as its creator, which only posting uses.
	readonly isHandedToBot: boolean;
}

// The portal room of the Teams chat, or null when the bridge opened none.
export async function fetchPortalRoom(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<PortalRoom | null> {
	const [room] = await database.db
		.select({
			roomId: portalRooms.roomId,
			chatType: portalRooms.chatType,
			encryptedAt: portalRooms.encryptedAt,
			teamsUserId: portalRooms.teamsUserId,
			teamsTenantId: portalRooms.teamsTenantId,
			handedToBotAt: portalRooms.handedToBotAt
		})
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	if (room === undefined) return null;
	const { roomId, chatType, encryptedAt, teamsUserId, teamsTenantId, handedToBotAt } = room;
	return {
		roomId,
		chatType,
		isEncrypted: encryptedAt !== null,
		teamsUserId,
		teamsTenantId,
		isHandedToBot: handedToBotAt !== null
	};
}

// Whether the bridge bot holds the room's power and reads its events: a group's room, which it
// created, and a 1:1's that its ghost handed it (#17). The ghost of any other 1:1 does.
export function isHeldByBot(room: Pick<PortalRoom, 'chatType' | 'isHandedToBot'>): boolean {
	return room.chatType === 'group' || room.isHandedToBot;
}

// Whether the chat's history is still to post: the bridge opened no portal room for the chat yet,
// or the room's history is pending.
export async function isHistoryDue(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<boolean> {
	const [room] = await database.db
		.select({ historyImportedAt: portalRooms.historyImportedAt })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room === undefined || room.historyImportedAt === null;
}

// Whether the chat's portal room opened whole: its history posted, or stopped, and its opening
// notice settled.
export async function isPortalRoomOpened(
	database: DatabaseHandle,
	teamsChatId: string
): Promise<boolean> {
	const [room] = await database.db
		.select({
			historyImportedAt: portalRooms.historyImportedAt,
			openingNoticeSettledAt: portalRooms.openingNoticeSettledAt
		})
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return (
		room !== undefined && room.historyImportedAt !== null && room.openingNoticeSettledAt !== null
	);
}

// The bridge found the portal room encrypted (#12): it relays the room no more, which its bot says
// once, and what the room was still to open with, its opening notice and its history, stops there.
// It returns true when the room is recorded as encrypted now, and false when it was already, or
// when the room is no portal room.
export async function saveRoomEncrypted(tx: DatabaseTransaction, roomId: string): Promise<boolean> {
	const [room] = await tx
		.update(portalRooms)
		.set({ encryptedAt: new Date() })
		.where(and(eq(portalRooms.roomId, roomId), isNull(portalRooms.encryptedAt)))
		.returning({ teamsChatId: portalRooms.teamsChatId });
	if (room === undefined) return false;
	await saveOpeningStopped(tx, room.teamsChatId);
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId,
		notice: { kind: 'roomEncrypted' },
		audience: { kind: 'room' }
	});
	return true;
}

// The chat's history is posted in its portal room, if the bridge opened one, or stops there.
export async function saveHistoryImported(
	db: Database | DatabaseTransaction,
	teamsChatId: string
): Promise<void> {
	await db
		.update(portalRooms)
		.set({ historyImportedAt: new Date() })
		.where(and(eq(portalRooms.teamsChatId, teamsChatId), isNull(portalRooms.historyImportedAt)));
}

// The internal user wrote in the chat's portal room: what the room was still to open with, its
// opening notice and its history, stops there, since it would show after their message.
export async function saveOpeningStopped(
	db: Database | DatabaseTransaction,
	teamsChatId: string
): Promise<void> {
	await saveOpeningNoticeSettled(db, teamsChatId);
	await saveHistoryImported(db, teamsChatId);
}

// The portal room of a 1:1 between a linked internal user and a Teams user without a link, under
// the chat's lock, which the caller holds: the Teams user's ghost, registered and named after
// them, creates it once, carries their name in it, brings the bridge bot in for its notices, and
// joins the internal user in their name as a direct chat (#7), before the opening notice, the
// first message the room opens with. A room the bridge found encrypted stops there (#12). Once a
// licensed account's room and a guest account's room with the same Teams user are both there, the
// first points to the second (#40). A room handed to the bridge bot, whose ghost left for the user
// who linked (#17), gets the ghost of the Teams user who writes, once it has no link, back first.
export async function ensurePortalRoom(
	deps: PortalRoomDeps,
	chatId: string,
	member: ChatMember,
	link: RoomLink,
	opening: PortalRoomOpening,
	ids: LogIds
): Promise<EnsuredPortalRoom> {
	const ensured = await ensureNamedGhost(deps, member, ids);
	if (!ensured.ok) return { ok: false, step: 'ghost', failure: ensured.failure };
	const ghost = ensured.value;
	const room = await ensureRoom(deps, chatId, ghost, link, member, opening.historyState);
	if (!room.ok) return { ok: false, step: 'room', failure: room.failure };
	const stored = await fetchPortalRoom(deps.database, chatId);
	if (stored?.isEncrypted === true) {
		return { ok: false, step: 'encrypted', roomId: room.value };
	}
	if (stored?.teamsTenantId === null) await saveTeamsTenant(deps.database, chatId, member);
	const roomIds = { ...ids, roomId: room.value };
	if (stored?.isHandedToBot === true) {
		const back = await ensureGhostBack(deps, ghost, roomIds);
		if (!back.ok) return { ok: false, step: 'room', failure: back.failure };
	}
	await nameGhostInRoom(deps, ghost, roomIds);
	const botJoined = await deps.botRooms.ensureBotIn(ghost.userId, room.value);
	if (!botJoined.ok) {
		deps.logger.warn(makeFailureIds(botJoined.failure, roomIds), 'bridge bot not in portal room');
	}
	const usersJoined = await ensureUsersJoined(deps, [link.matrixUserId], ghost.userId, roomIds);
	if (!usersJoined.ok) return usersJoined;
	const creator = { creatorUserId: ghost.userId, botJoined };
	const noticed = await ensureOpeningNotice(deps, chatId, roomIds, opening, creator);
	if (!noticed.ok) return noticed;
	await ensureLicensedRoomPointed(deps, chatId, roomIds);
	return { ok: true, ghost, roomId: room.value };
}

// The internal user asks for a 1:1 whose portal room they left, or whose invite they declined: the
// room's ghost, or the bridge bot in a room handed to it (#17), invites them again (#73), under the
// chat's lock, which the caller holds. ensurePortalRoom then joins them in their name, as at the
// room's opening. A user still in the room, or invited to it, gets no new invite, and a room the
// bridge relays no more, found encrypted (#12), none either. A refusal for good stops the caller
// too: the user would be told of a room they cannot enter.
export async function inviteUserBack(
	deps: PortalRoomDeps,
	chatId: string,
	member: Pick<ChatMember, 'teamsUserId'>,
	userId: string
): Promise<{ readonly ok: true } | FailedStep> {
	const room = await fetchPortalRoom(deps.database, chatId);
	if (room === null || room.isEncrypted) return { ok: true };
	const { roomId } = room;
	const ghostUserId = isHeldByBot(room) ? null : deps.ghosts.makeGhostUserId(member.teamsUserId);
	const membership = await deps.gateway.fetchMembership(ghostUserId, roomId, userId);
	if (!membership.ok) return { ok: false, step: 'user', failure: membership.failure };
	if (isJoinedOrInvited(membership.value ?? undefined)) return { ok: true };
	const invited =
		ghostUserId === null
			? await deps.gateway.inviteToRoom(roomId, userId)
			: await deps.gateway.inviteToRoomAsGhost(ghostUserId, roomId, userId);
	if (!invited.ok) return { ok: false, step: 'user', failure: invited.failure };
	deps.internalUserRooms.forget(userId, roomId);
	return { ok: true };
}

// Each linked internal user the room invites joins it in their name (#7), before anything is
// posted there: a 1:1's room, whose ghost reads the membership, as a direct chat with the ghost;
// a group's, whose bridge bot reads it, as a room. A 1:1's room that follows its chat's members
// (#17) is read by the bridge bot, and joins a user's direct chats with the other member, whom
// the caller names. A refusal for good is logged, and leaves the user invited; a failure that may
// pass holds the room back.
async function ensureUsersJoined(
	deps: PortalRoomDeps,
	userIds: readonly string[],
	ghostUserId: string | null,
	roomIds: LogIds & { readonly roomId: string },
	findDirectWith: (userId: string) => string | null = () => null
): Promise<{ readonly ok: true } | FailedStep> {
	for (const userId of new Set(userIds)) {
		const joined = await deps.internalUserRooms.ensureJoined(
			{
				userId,
				roomId: roomIds.roomId,
				ghostUserId,
				directWith: findDirectWith(userId)
			},
			roomIds
		);
		if (joined.ok) continue;
		if (joined.failure.kind === 'transient') {
			return { ok: false, step: 'user', failure: joined.failure };
		}
		deps.logger.warn(makeFailureIds(joined.failure, roomIds), 'internal user not joined');
	}
	return { ok: true };
}

// Whether the chat's portal room waits for its opening notice. A chat without a room has none to
// post it in.
async function isOpeningNoticeDue(database: DatabaseHandle, teamsChatId: string): Promise<boolean> {
	const [room] = await database.db
		.select({ openingNoticeSettledAt: portalRooms.openingNoticeSettledAt })
		.from(portalRooms)
		.where(eq(portalRooms.teamsChatId, teamsChatId));
	return room !== undefined && room.openingNoticeSettledAt === null;
}

// The opening notice of the chat's portal room went, met a refusal for good, or stops there.
async function saveOpeningNoticeSettled(
	db: Database | DatabaseTransaction,
	teamsChatId: string
): Promise<void> {
	await db
		.update(portalRooms)
		.set({ openingNoticeSettledAt: new Date() })
		.where(
			and(eq(portalRooms.teamsChatId, teamsChatId), isNull(portalRooms.openingNoticeSettledAt))
		);
}

// The bridge bot's first message in a portal room, before its history and the message that opens
// it, tells what does not cross (#11), once: its transaction id, the same at each attempt, gives
// back the event the homeserver made for a send that a stop kept from being recorded
// (architecture.md). It needs the bot in the room: a failure of the bot's join, as of the notice,
// that may pass holds the message back, so that the notice keeps its place; one for good is
// logged, and the room goes on without the notice. A message of the history carries its Teams
// time, and the notice the millisecond before, so that a client that orders events by their time
// shows it first too.
//
// A room the homeserver encrypted as it created it, as ADR 0003 foresees of a server that encrypts
// new rooms, gets instead the bot's notice that the bridge relays it no more (#12): the room's state,
// which its creator reads, shows it before anything is posted. A failure of that read that may pass
// holds the message back, as a failure of the notice does; one for good is logged, and the room
// opens as an unencrypted one.
async function ensureOpeningNotice(
	deps: PortalRoomDeps,
	teamsChatId: string,
	roomIds: LogIds & { readonly roomId: string },
	opening: PortalRoomOpening,
	{ creatorUserId, botJoined }: OpeningCreator
): Promise<{ readonly ok: true } | FailedStep | EncryptedPortalRoom> {
	if (!(await isOpeningNoticeDue(deps.database, teamsChatId))) return { ok: true };
	const { roomId } = roomIds;
	const encrypted = await deps.gateway.isRoomEncrypted(creatorUserId, roomId);
	if (!encrypted.ok && encrypted.failure.kind === 'transient') {
		return { ok: false, step: 'notice', failure: encrypted.failure };
	}
	if (!encrypted.ok) {
		deps.logger.warn(makeFailureIds(encrypted.failure, roomIds), 'portal room encryption not read');
	} else if (encrypted.value) {
		await deps.database.db.transaction((tx) => saveRoomEncrypted(tx, roomId));
		return { ok: false, step: 'encrypted', roomId };
	}
	const editsCross = botJoined.ok ? await opening.editsCross() : false;
	const sent = botJoined.ok
		? await deps.gateway.sendNotice(
				roomId,
				renderNotice({ kind: 'openingNotice', editsCross }, deps.bridgeLanguage),
				`portal-room.${computeDigest(teamsChatId)}.opening-notice`,
				null,
				opening.sentAt === null ? null : new Date(opening.sentAt.getTime() - 1)
			)
		: botJoined;
	if (!sent.ok && sent.failure.kind === 'transient') {
		return { ok: false, step: botJoined.ok ? 'notice' : 'bot', failure: sent.failure };
	}
	if (!sent.ok) deps.logger.warn(makeFailureIds(sent.failure, roomIds), 'opening notice not sent');
	await saveOpeningNoticeSettled(deps.database.db, teamsChatId);
	return { ok: true };
}

// The creator of a portal room, which reads the room's state, a 1:1's ghost or, for null, the bridge
// bot of a group, and the bot's join, which the opening notice needs.
interface OpeningCreator {
	readonly creatorUserId: string | null;
	readonly botJoined: HomeserverCallResult;
}

// A group chat between linked internal users and Teams users without a link, as the message that
// opens its portal room shows it.
export interface GroupChat {
	readonly chatId: string;
	readonly topic: string | null;
	// The Teams users without a link, each of whom gets a ghost in the room.
	readonly unlinked: readonly ChatMember[];
	// The Matrix accounts of the chat's linked internal users, whom the room invites.
	readonly linkedUserIds: readonly string[];
}

// The name of a group's portal room: the chat's topic, or else the display names of its Teams users
// without a link, in the order Teams lists them, joined by commas, without the "(Teams)" their ghosts
// carry (docs/decisions.md, 2026-12-12). Empty for a chat with neither.
export function computeGroupRoomName(group: Pick<GroupChat, 'topic' | 'unlinked'>): string {
	return group.topic ?? group.unlinked.map(({ displayName }) => displayName).join(', ');
}

// The portal room of a group chat, under the chat's lock, which the caller holds: the bridge bot
// creates it once, named after the chat's topic, or else after its Teams users as Teams lists them,
// with the ghost of each Teams user without a link in it, each under their name in the room, and
// each linked internal user invited (#14), then joined in their name (#7). The bot, which created
// it, posts its notices there, the opening notice first. The sender's ghost is made to join and
// given its name in the room each time, which this process does once per room: a ghost a failure
// kept out at creation joins with its first message. An existing room follows the chat's members
// when the message lists others than this process made the room hold: someone new, as a Teams user
// added to the chat or an internal user who linked since (#16), or someone the chat no longer
// lists, whose removal the event of Teams may not have told yet, before anything is posted there.
// A room the bridge found encrypted stops there (#12).
export async function ensureGroupPortalRoom(
	deps: PortalRoomDeps,
	group: GroupChat,
	sender: ChatMember,
	opening: PortalRoomOpening,
	ids: LogIds
): Promise<EnsuredPortalRoom> {
	const sent = await ensureNamedGhost(deps, sender, ids);
	if (!sent.ok) return { ok: false, step: 'ghost', failure: sent.failure };
	const ghost = sent.value;
	const existing = await fetchPortalRoom(deps.database, group.chatId);
	if (existing?.isEncrypted === true) {
		return { ok: false, step: 'encrypted', roomId: existing.roomId };
	}
	const room =
		existing === null
			? await createGroupPortalRoom(deps, group, opening.historyState, ids)
			: { ok: true as const, roomId: existing.roomId };
	if (!room.ok) return room;
	const { roomId } = room;
	const roomIds = { ...ids, roomId };
	if (
		existing !== null &&
		!deps.botRooms.holdsExactly(roomId, computeGroupMemberIds(deps, group))
	) {
		const followed = await followGroupMembers(deps, roomId, group, ids);
		if (!followed.ok) return { ok: false, step: 'room', failure: followed.failure };
	}
	const usersJoined = await ensureUsersJoined(deps, group.linkedUserIds, null, roomIds);
	if (!usersJoined.ok) return usersJoined;
	const noticed = await ensureOpeningNotice(deps, group.chatId, roomIds, opening, BOT_CREATOR);
	if (!noticed.ok) return noticed;
	const joined = await deps.ghosts.ensureJoined(ghost, roomId);
	if (!joined.ok) return { ok: false, step: 'room', failure: joined.failure };
	await nameGhostInRoom(deps, ghost, roomIds);
	return { ok: true, ghost, roomId };
}

// A chat whose members all have a link, which its portal room, open, still bridges (#17): the
// Matrix accounts of its linked internal users, and no Teams user without a link to hold a ghost.
export interface AllLinkedChat {
	readonly chatId: string;
	readonly chatType: ChatType;
	readonly linkedUserIds: readonly string[];
}

// A portal room that closed since the message was read, which leaves its chat bridged no more.
export interface ClosedPortalRoom {
	readonly ok: false;
	readonly step: 'closed';
}

// The open portal room of a chat whose members all have a link, under the chat's lock, which the
// caller holds, ready for a linked internal user to post in under their own Matrix account (#17): no
// Teams user without a link writes there or holds a ghost, so that none is made or brought in. The
// room follows the chat's members when the message lists others than this process made the room
// hold, a 1:1's as a group's (#16): an internal user who linked since may write before the room
// review that their link queued has run, when they are not in the room yet and the ghost of their
// Teams account holds it still, which gives the bridge bot the room's power as it leaves. Each
// linked internal user then joins it in their name (#7), before anything is posted there; its name
// stays. A room the bridge found encrypted stops there (#12), and one that closed since is none.
export async function ensureOpenPortalRoom(
	deps: PortalRoomDeps,
	chat: AllLinkedChat,
	opening: PortalRoomOpening,
	ids: LogIds
): Promise<
	| { readonly ok: true; readonly roomId: string }
	| FailedStep
	| EncryptedPortalRoom
	| ClosedPortalRoom
> {
	const existing = await fetchPortalRoom(deps.database, chat.chatId);
	if (existing === null) return { ok: false, step: 'closed' };
	if (existing.isEncrypted) return { ok: false, step: 'encrypted', roomId: existing.roomId };
	const { roomId } = existing;
	const isGroup = chat.chatType === 'group';
	const group = { unlinked: [], linkedUserIds: chat.linkedUserIds };
	const roomIds = { ...ids, roomId };
	if (!deps.botRooms.holdsExactly(roomId, computeGroupMemberIds(deps, group))) {
		const followed = await followGroupMembers(deps, roomId, group, ids, isGroup ? null : existing);
		if (!followed.ok) return { ok: false, step: 'room', failure: followed.failure };
	}
	const usersJoined = await ensureUsersJoined(
		deps,
		group.linkedUserIds,
		null,
		roomIds,
		isGroup ? undefined : (userId) => group.linkedUserIds.find((id) => id !== userId) ?? null
	);
	if (!usersJoined.ok) return usersJoined;
	const noticed = await ensureOpeningNotice(deps, chat.chatId, roomIds, opening, BOT_CREATOR);
	if (!noticed.ok) return noticed;
	return { ok: true, roomId };
}

// The bridge bot created a group's room, so it is in it, and joined a 1:1's to take its power when the
// ghost handed the room over (`handOverPower`): it reads their state as their creator would.
const BOT_CREATOR: OpeningCreator = { creatorUserId: null, botJoined: { ok: true } };

// The room is recorded as soon as the homeserver created it, as a 1:1's is. Each ghost joins and
// takes its name in the room; one that fails to join holds the room back only from its own
// messages, which make it join.
async function createGroupPortalRoom(
	deps: PortalRoomDeps,
	group: GroupChat,
	historyState: HistoryState,
	ids: LogIds
): Promise<{ readonly ok: true; readonly roomId: string } | FailedStep> {
	const ghosts: Ghost[] = [];
	for (const member of group.unlinked) {
		const ensured = await ensureNamedGhost(deps, member, ids);
		if (!ensured.ok) return { ok: false, step: 'ghost', failure: ensured.failure };
		ghosts.push(ensured.value);
	}
	const created = await deps.gateway.createGroupRoom(
		computeGroupRoomName(group),
		[...new Set(group.linkedUserIds), ...ghosts.map(({ userId }) => userId)],
		group.chatId
	);
	if (!created.ok) return { ok: false, step: 'room', failure: created.failure };
	await saveNewPortalRoom(deps.database, group.chatId, created.value, 'group', historyState, null);
	const roomIds = { ...ids, roomId: created.value };
	await giveMemberRights(deps, created.value, group.linkedUserIds, roomIds);
	for (const ghost of ghosts) {
		const joined = await deps.ghosts.ensureJoined(ghost, created.value);
		if (joined.ok) {
			await nameGhostInRoom(deps, ghost, roomIds);
		} else {
			deps.logger.warn(makeFailureIds(joined.failure, roomIds), 'ghost not in portal room');
		}
	}
	deps.botRooms.rememberMembers(created.value, computeGroupMemberIds(deps, group));
	return { ok: true, roomId: created.value };
}

// The linked internal users of a group's portal room invite people there and remove them, which the
// Teams chat follows (#15): the homeserver then lets the bridge see the invites and the removals.
// A failure is logged and left to the next time the room follows the chat's members, which gives
// the rights again, as it does for a room opened before.
async function giveMemberRights(
	deps: PortalRoomDeps,
	roomId: string,
	linkedUserIds: readonly string[],
	ids: LogIds
): Promise<void> {
	const given = await deps.gateway.ensureMemberRights(roomId, linkedUserIds);
	if (!given.ok) deps.logger.warn(makeFailureIds(given.failure, ids), 'member rights not given');
}

// What the room did to follow the chat's members.
export interface FollowedMembers {
	readonly ghostsJoined: number;
	readonly ghostsLeft: number;
	readonly usersInvited: number;
	readonly usersRemoved: number;
}

// What the follow of a 1:1's portal room needs of it (#17): the Teams user whose ghost created it,
// and whether that ghost handed it to the bridge bot.
export type OneOnOneRoom = Pick<PortalRoom, 'teamsUserId' | 'isHandedToBot'>;

// A portal room follows the chat's members (#16), as the room's members, read as the bridge bot,
// show them: the ghost of each Teams user without a link joins, the bot inviting it first; each
// linked internal user is invited, unless they left the room themselves, whom #73 leaves to the
// chat command, then joined in their name (#7); a ghost the chat no longer holds a Teams user for
// leaves; and an internal user whose Teams account the chat no longer lists is removed by the bot,
// as is one without a link, whose link ended (#17); and a group's linked internal users are
// given the power to invite and remove people, as they are when the room opens. A failure the
// homeserver may not meet again holds the room back, and the caller's next attempt follows the
// members again; one for good, the room's members unread included, is logged and leaves the others
// to follow.
//
// A 1:1's room follows its two members the same way, with what its ghost's place asks (#17). The
// ghost created the room and holds its power alone, so that a ghost that leaves, for the user whose
// link started, first gives the bridge bot the power, which then invites, removes and redacts
// there, and the room records that it was handed to the bot: the bot reads it from then on. A user
// who joins has the room as a direct chat with the other member, the ghost or the other internal
// user. A group's linked users get the rights #15 gives, a 1:1's none.
export async function followGroupMembers(
	deps: PortalRoomDeps,
	roomId: string,
	group: Pick<GroupChat, 'unlinked' | 'linkedUserIds'>,
	ids: LogIds,
	oneOnOne: OneOnOneRoom | null = null
): Promise<HomeserverResult<FollowedMembers>> {
	const roomIds = { ...ids, roomId };
	const listed = await deps.gateway.listRoomMembers(roomId);
	if (!listed.ok) {
		if (listed.failure.kind === 'transient') return listed;
		deps.logger.warn(makeFailureIds(listed.failure, roomIds), 'room members not read');
		deps.botRooms.rememberMembers(roomId, computeGroupMemberIds(deps, group));
		return { ok: true, value: NOTHING_FOLLOWED };
	}
	const members = new Map(listed.value.map((member) => [member.userId, member]));
	const memberships = new Map(listed.value.map(({ userId, membership }) => [userId, membership]));
	const isInRoom = (userId: string): boolean => isJoinedOrInvited(memberships.get(userId));
	const pending = await fetchPendingMemberChanges(deps.database, roomId);
	let ghostsJoined = 0;
	let ghostsLeft = 0;
	let usersInvited = 0;
	let usersRemoved = 0;
	const ghostIds = new Set<string>();
	const leavingCreator =
		oneOnOne === null ? null : findLeavingCreator(deps, listed.value, group, oneOnOne);
	if (leavingCreator !== null) {
		const handed = await handOverPower(deps, leavingCreator, roomIds);
		if (!handed.ok && handed.failure.kind === 'transient') return handed;
		if (handed.ok) {
			// The bot reads and redacts from here, before the ghost has left: a message of Teams that
			// comes between the two finds the room already read by the bot.
			await saveHandedToBot(deps.database, roomId);
		} else {
			deps.logger.warn(makeFailureIds(handed.failure, roomIds), 'room power not handed over');
			ghostIds.add(leavingCreator);
		}
	}
	for (const member of group.unlinked) {
		const ensured = await ensureNamedGhost(deps, member, ids);
		if (!ensured.ok) {
			if (ensured.failure.kind === 'transient') return ensured;
			deps.logger.warn(makeFailureIds(ensured.failure, roomIds), 'ghost not in portal room');
			continue;
		}
		const ghost = ensured.value;
		ghostIds.add(ghost.userId);
		if (pending.removed.has(ghost.userId)) continue;
		if (memberships.get(ghost.userId) !== 'join') {
			const joined = await inviteAndJoin(deps, roomId, ghost, isInRoom(ghost.userId));
			if (!joined.ok && joined.failure.kind === 'transient') return joined;
			if (!joined.ok) {
				deps.logger.warn(makeFailureIds(joined.failure, roomIds), 'ghost not in portal room');
				continue;
			}
			ghostsJoined += 1;
		}
		await nameGhostInRoom(deps, ghost, roomIds);
	}
	const linkedUserIds = new Set(group.linkedUserIds);
	for (const userId of linkedUserIds) {
		if (isInRoom(userId) || hasLeftThemselves(members.get(userId))) continue;
		if (pending.removed.has(userId)) continue;
		const invited = await deps.gateway.inviteToRoom(roomId, userId);
		if (!invited.ok && invited.failure.kind === 'transient') return invited;
		if (invited.ok) {
			usersInvited += 1;
			deps.internalUserRooms.forget(userId, roomId);
		} else {
			deps.logger.warn(makeFailureIds(invited.failure, roomIds), 'user not invited');
		}
	}
	if (oneOnOne === null) await giveMemberRights(deps, roomId, [...linkedUserIds], roomIds);
	const others = [...memberships].flatMap(([userId, membership]) =>
		isJoinedOrInvited(membership) &&
		userId !== deps.gateway.botUserId &&
		!ghostIds.has(userId) &&
		!linkedUserIds.has(userId) &&
		!pending.added.has(userId) &&
		!isInvitedByMember(deps, members.get(userId))
			? [userId]
			: []
	);
	for (const userId of others) {
		const isGhost = deps.gateway.isBridgeUser(userId);
		const removal = isGhost
			? await deps.ghosts.leave(userId, roomId)
			: await removeUser(deps, roomId, userId, oneOnOne !== null);
		if (!removal.ok && removal.failure.kind === 'transient') return removal;
		if (!removal.ok) {
			deps.logger.warn(makeFailureIds(removal.failure, roomIds), 'member not removed');
		} else if (isGhost) ghostsLeft += 1;
		else usersRemoved += 1;
	}
	const usersJoined = await ensureUsersJoined(
		deps,
		[...linkedUserIds],
		null,
		roomIds,
		oneOnOne === null
			? undefined
			: (userId) => [...ghostIds, ...linkedUserIds].find((id) => id !== userId) ?? null
	);
	if (!usersJoined.ok) return usersJoined;
	// What the listing asked, the creator whose power could not be handed over left out: it stays in
	// the room, and the next message, which lists no such member, does not follow again for it.
	deps.botRooms.rememberMembers(
		roomId,
		[...ghostIds, ...linkedUserIds].filter((userId) => userId !== leavingCreator)
	);
	return { ok: true, value: { ghostsJoined, ghostsLeft, usersInvited, usersRemoved } };
}

// The ghost that created a 1:1's room, when the chat no longer holds a Teams user without a link for
// it, as when the user whose account it stood for linked (#17): it leaves the room, which it holds
// the power of alone, so that it hands the power over first. Null when the ghost is the Teams user
// the room is with still, or has left already.
function findLeavingCreator(
	deps: PortalRoomDeps,
	members: readonly RoomMembership[],
	group: Pick<GroupChat, 'unlinked'>,
	oneOnOne: OneOnOneRoom
): string | null {
	if (oneOnOne.isHandedToBot) return null;
	const isGhostJoined = ({ userId, membership }: RoomMembership): boolean =>
		membership === 'join' && deps.gateway.isBridgeUser(userId) && userId !== deps.gateway.botUserId;
	const creator =
		oneOnOne.teamsUserId === null
			? members.find(isGhostJoined)?.userId
			: deps.ghosts.makeGhostUserId(oneOnOne.teamsUserId);
	if (
		creator === undefined ||
		!members.some((member) => member.userId === creator && isGhostJoined(member))
	) {
		return null;
	}
	const isWanted = group.unlinked.some(
		({ teamsUserId }) => deps.ghosts.makeGhostUserId(teamsUserId) === creator
	);
	return isWanted ? null : creator;
}

// The bridge bot takes the room's power over from the ghost that made the room, which it is in for
// the notices it sends there, before the ghost leaves it: the bot may not be in a room opened before
// it joined portal rooms, and the ghost, which holds the room's power, invites it.
async function handOverPower(
	deps: PortalRoomDeps,
	creatorUserId: string,
	roomIds: LogIds & { readonly roomId: string }
): Promise<HomeserverCallResult> {
	const botJoined = await deps.botRooms.ensureBotIn(creatorUserId, roomIds.roomId);
	if (!botJoined.ok) return botJoined;
	return deps.gateway.giveBotPower(creatorUserId, roomIds.roomId);
}

// An internal user leaves a room as the bridge bot removes them: a group's, which the bot created,
// or a 1:1's, which its ghost created and the bot holds the power of once the ghost handed it over.
function removeUser(
	deps: PortalRoomDeps,
	roomId: string,
	userId: string,
	isOneOnOne: boolean
): Promise<HomeserverCallResult> {
	return isOneOnOne
		? deps.gateway.takeOutOfRoom(roomId, userId)
		: deps.gateway.kickFromRoom(roomId, userId);
}

// The 1:1's ghost that created the room handed it to the bridge bot, which holds its power and reads
// its events from then on.
async function saveHandedToBot(database: DatabaseHandle, roomId: string): Promise<void> {
	await database.db
		.update(portalRooms)
		.set({ handedToBotAt: new Date() })
		.where(and(eq(portalRooms.roomId, roomId), isNull(portalRooms.handedToBotAt)));
}

// An invite that a member sent, not the bridge bot: the bridge carries it to Teams, whose change
// may not have reached the room's follow yet, before it keeps or revokes it (#15).
function isInvitedByMember(deps: PortalRoomDeps, member: RoomMembership | undefined): boolean {
	return member?.membership === 'invite' && member.setBy !== deps.gateway.botUserId;
}

// The members that the room's changes still waiting for Teams concern, which the room follows no
// further than the chat does (#15): an invite whose addition waits is no member to remove, and a
// member whose removal waits is none to bring back.
async function fetchPendingMemberChanges(
	database: DatabaseHandle,
	roomId: string
): Promise<{ readonly added: ReadonlySet<string>; readonly removed: ReadonlySet<string> }> {
	const pending = await database.db
		.select({ kind: memberChanges.kind, target: memberChanges.target })
		.from(memberChanges)
		.where(eq(memberChanges.roomId, roomId));
	// An addition by address names no Matrix user: the room holds nobody for it, and changes nothing
	// before Teams took it.
	const targetsOf = (kind: 'addition' | 'removal'): Set<string> =>
		new Set(
			pending.flatMap((change) =>
				change.kind === kind && change.target !== null ? [change.target] : []
			)
		);
	return { added: targetsOf('addition'), removed: targetsOf('removal') };
}

// The ghost of a Teams user without a link is in a 1:1's room that its ghost handed to the bridge
// bot, to leave it for the user who linked (#17), as it is to post there: the bot, which holds the
// room's power, invites it first and it joins. The room's follow does the same when its review
// comes first.
async function ensureGhostBack(
	deps: PortalRoomDeps,
	ghost: Ghost,
	roomIds: LogIds & { readonly roomId: string }
): Promise<HomeserverCallResult> {
	const membership = await deps.gateway.fetchMembership(null, roomIds.roomId, ghost.userId);
	if (!membership.ok) return membership;
	if (membership.value === 'join') return { ok: true };
	return inviteAndJoin(deps, roomIds.roomId, ghost, membership.value === 'invite');
}

// The bot invites a ghost the room holds no invite for, then the ghost joins.
async function inviteAndJoin(
	deps: PortalRoomDeps,
	roomId: string,
	ghost: Ghost,
	isInvited: boolean
): Promise<HomeserverCallResult> {
	if (!isInvited) {
		const invited = await deps.gateway.inviteToRoom(roomId, ghost.userId);
		if (!invited.ok) return invited;
	}
	return deps.ghosts.rejoin(ghost, roomId);
}

const NOTHING_FOLLOWED: FollowedMembers = {
	ghostsJoined: 0,
	ghostsLeft: 0,
	usersInvited: 0,
	usersRemoved: 0
};

// A member in the room, or invited to it, as its member event's membership tells; one who left,
// was banned or knocks is neither.
function isJoinedOrInvited(membership: string | undefined): boolean {
	return membership === 'join' || membership === 'invite';
}

// A member who left the room, or declined its invite, by themselves rather than removed by the
// bridge bot.
function hasLeftThemselves(member: RoomMembership | undefined): boolean {
	return member?.membership === 'leave' && member.setBy === member.userId;
}

// The Matrix users a group's portal room holds besides the bridge bot: the ghosts of its Teams
// users without a link, and its linked internal users.
function computeGroupMemberIds(
	deps: PortalRoomDeps,
	group: Pick<GroupChat, 'unlinked' | 'linkedUserIds'>
): string[] {
	return [
		...group.unlinked.map(({ teamsUserId }) => deps.ghosts.makeGhostUserId(teamsUserId)),
		...group.linkedUserIds
	];
}

// The Teams user's ghost, registered and named after them, the homeserver's refusal of the name
// logged.
async function ensureNamedGhost(
	deps: PortalRoomDeps,
	member: ChatMember,
	ids: LogIds
): Promise<HomeserverResult<Ghost>> {
	const ensured = await deps.ghosts.ensureGhost(member.teamsUserId, member.displayName);
	if (!ensured.ok) return ensured;
	const { ghost, refusal } = ensured.value;
	if (refusal !== null)
		deps.logger.info(makeFailureIds(refusal, ids), 'ghost display name refused');
	return { ok: true, value: ghost };
}

// The ghost's name in the room only tells who writes: a failure to give it holds nothing back.
async function nameGhostInRoom(
	deps: PortalRoomDeps,
	ghost: Ghost,
	roomIds: LogIds & { readonly roomId: string }
): Promise<void> {
	const named = await deps.ghosts.ensureRoomName(ghost, roomIds.roomId);
	if (!named.ok) {
		deps.logger.warn(makeFailureIds(named.failure, roomIds), 'ghost room name not set');
	}
}

// The room is recorded as soon as the homeserver created it. A stop between the two leaves an
// empty room behind, and the next attempt creates another: accepted for the proof of concept. The
// room carries the ghost's display name, which tells the user who writes even where the homeserver
// refused that name to the ghost.
async function ensureRoom(
	deps: PortalRoomDeps,
	chatId: string,
	ghost: Ghost,
	link: RoomLink,
	member: ChatMember,
	historyState: HistoryState
): Promise<HomeserverIdResult> {
	const existing = await fetchPortalRoomId(deps.database, chatId);
	if (existing !== null) return { ok: true, value: existing };
	const created = await deps.gateway.createDirectRoom(
		ghost.userId,
		link.matrixUserId,
		ghost.displayName,
		chatId
	);
	if (created.ok) {
		const members = {
			internalUserId: link.matrixUserId,
			accountKind: link.kind,
			accountTenantId: link.tenantId,
			teamsUserId: member.teamsUserId.toLowerCase(),
			teamsTenantId: member.tenantId.toLowerCase()
		};
		await saveNewPortalRoom(
			deps.database,
			chatId,
			created.value,
			'oneOnOne',
			historyState,
			members
		);
	}
	return created;
}

// Whom a 1:1 is between, which its room records as it is created and no later, so that a licensed
// account's room finds the guest account's room with the same Teams user (#40).
type OneOnOneMembers = Required<
	Pick<
		typeof portalRooms.$inferInsert,
		'internalUserId' | 'accountKind' | 'accountTenantId' | 'teamsUserId' | 'teamsTenantId'
	>
>;

// A 1:1's room that the bridge opened before it kept the tenant of its Teams user learns it from the
// next message that finds it.
async function saveTeamsTenant(
	database: DatabaseHandle,
	teamsChatId: string,
	member: ChatMember
): Promise<void> {
	await database.db
		.update(portalRooms)
		.set({ teamsTenantId: member.tenantId.toLowerCase() })
		.where(
			and(
				eq(portalRooms.teamsChatId, teamsChatId),
				eq(portalRooms.teamsUserId, member.teamsUserId.toLowerCase())
			)
		);
}

// Records the portal room the homeserver just created for the chat, which waits for its opening
// notice, and for its history while that is pending; a 1:1's with its members, a group's without.
async function saveNewPortalRoom(
	database: DatabaseHandle,
	teamsChatId: string,
	roomId: string,
	chatType: ChatType,
	historyState: HistoryState,
	members: OneOnOneMembers | null
): Promise<void> {
	await database.db.insert(portalRooms).values({
		teamsChatId,
		roomId,
		chatType,
		historyImportedAt: historyState === 'imported' ? new Date() : null,
		openingNoticeSettledAt: null,
		...members
	});
}
