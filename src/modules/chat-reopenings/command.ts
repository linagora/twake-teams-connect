import { randomUUID } from 'node:crypto';

import { and, asc, count, eq, gt, isNotNull, isNull, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

import type { DatabaseTransaction } from '../../infra/db.js';
import {
	cutFirstWord,
	REOPEN_OFFER_CHATS,
	REOPEN_OFFER_MINUTES,
	REOPEN_WORDS_LENGTH,
	type ChatList,
	type Notice
} from '../../notices.js';
import { portalRooms } from '../bridging/schema.js';
import { listPreparingTenants, type Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { chatReopenings, reopenOffers } from './schema.js';

// How long an offer waits for its answer, as the database's clock counts it.
export const OFFER_LIFETIME_SECONDS = REOPEN_OFFER_MINUTES * 60;

// How many of the chats that no guest account reaches the offer names: it counts the others.
const NAMED_LOST_CHATS = 20;

// A `reopen` the bridge bot received in its direct chat with the user.
export interface ReopenCommand {
	readonly userId: string;
	// The bridge bot's direct chat, where the answers go.
	readonly roomId: string;
	readonly eventId: string;
	// The rest of the message after the command's name.
	readonly argument: string;
}

// What the command asks: the offer; the offer with the user's own words, which the command's event
// holds, for one of the two messages; the reopening of all the chats offered, or of some of them.
type Request =
	| { readonly kind: 'offer' }
	| { readonly kind: 'words'; readonly message: 'new' | 'old' }
	| { readonly kind: 'all' }
	| { readonly kind: 'some'; readonly numbers: readonly number[] }
	| { readonly kind: 'unreadable' };

function parseRequest(argument: string): Request {
	if (argument === '') return { kind: 'offer' };
	const { word, rest } = cutFirstWord(argument);
	const name = word.toLowerCase();
	if (name === 'yes' && rest === '') return { kind: 'all' };
	if (name === 'new' || name === 'old') {
		const { length } = Array.from(rest);
		return length > 0 && length <= REOPEN_WORDS_LENGTH
			? { kind: 'words', message: name }
			: { kind: 'unreadable' };
	}
	const numbers = argument.split(/[\s,]+/u).filter((part) => part !== '');
	return numbers.length > 0 && numbers.every((part) => /^\d+$/u.test(part))
		? { kind: 'some', numbers: numbers.map(Number) }
		: { kind: 'unreadable' };
}

// Answers a `reopen` at once, from the database alone, and queues the chats of an offer that the user
// confirms for the reopening worker, which goes on from there. Nothing leaves in the user's name before
// they read the chats and the two messages, and confirm them (docs/decisions.md, 2026-12-31, #591).
export async function requestReopening(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: ReopenCommand
): Promise<Notice> {
	const user = allowlist.findUser(command.userId);
	if (user === null) return { kind: 'notOnAllowlist' };
	const [link] = await tx
		.select({ id: links.id })
		.from(links)
		.where(eq(links.matrixUserId, command.userId))
		.limit(1);
	if (link === undefined) {
		const preparing = listPreparingTenants(user, new Set());
		return { kind: 'noLink', tenant: null, preparing: preparing.map(({ name }) => name) };
	}
	const left = await countReopeningsLeft(tx, command.userId);
	if (left > 0) return { kind: 'reopenRunning', left };
	const request = parseRequest(command.argument);
	switch (request.kind) {
		case 'offer':
			return offerChats(tx, allowlist, command, NO_WORDS);
		case 'words': {
			const offer = await lockOffer(tx, command);
			const { eventId } = command;
			return offerChats(
				tx,
				allowlist,
				command,
				request.message === 'new'
					? { newWordsEventId: eventId, oldWordsEventId: offer?.oldWordsEventId ?? null }
					: { newWordsEventId: offer?.newWordsEventId ?? null, oldWordsEventId: eventId }
			);
		}
		case 'all':
			return confirmOffer(tx, allowlist, command, null);
		case 'some':
			return confirmOffer(tx, allowlist, command, request.numbers);
		case 'unreadable':
			return { kind: 'reopenUsage' };
	}
}

// The user's own words for each message, by the event that holds them; null for the bridge's.
type OfferWords = Pick<typeof reopenOffers.$inferSelect, 'newWordsEventId' | 'oldWordsEventId'>;

const NO_WORDS: OfferWords = { newWordsEventId: null, oldWordsEventId: null };

// The chats of the user's request that the reopening worker has not ended yet: one request goes on
// at a time.
async function countReopeningsLeft(tx: DatabaseTransaction, userId: string): Promise<number> {
	const [left] = await tx
		.select({ count: count() })
		.from(chatReopenings)
		.where(and(eq(chatReopenings.matrixUserId, userId), isNull(chatReopenings.outcome)));
	return left?.count ?? 0;
}

// A 1:1 of the user's licensed account that no guest account of theirs has yet.
interface LicensedChat {
	readonly roomId: string;
	readonly teamsUserId: string | null;
	readonly teamsTenantId: string | null;
	// The guest link that reaches the chat's Teams user, whose tenant it is in; null for none.
	readonly guestLinkId: string | null;
	// The licensed account's link while it serves, which can still write in the chat.
	readonly licensedLinkId: string | null;
}

// The 1:1s of the user's licensed accounts whose Teams user has none with a guest account of theirs:
// a room the bridge relays still, the first opened first. A room handed to the bridge bot is with an
// internal user who linked since, and writes in Twake Chat (#17).
async function fetchLicensedChats(
	tx: DatabaseTransaction,
	userId: string
): Promise<readonly LicensedChat[]> {
	const guestLink = alias(links, 'guest_link');
	const licensedLink = alias(links, 'licensed_link');
	const guestRoom = alias(portalRooms, 'guest_room');
	return tx
		.select({
			roomId: portalRooms.roomId,
			teamsUserId: portalRooms.teamsUserId,
			teamsTenantId: portalRooms.teamsTenantId,
			guestLinkId: guestLink.id,
			licensedLinkId: licensedLink.id
		})
		.from(portalRooms)
		.leftJoin(
			guestLink,
			and(
				eq(guestLink.matrixUserId, portalRooms.internalUserId),
				eq(sql`${guestLink.tenantId}::text`, portalRooms.teamsTenantId),
				eq(guestLink.kind, 'guest'),
				isNull(guestLink.brokenAt)
			)
		)
		.leftJoin(
			licensedLink,
			and(
				eq(licensedLink.matrixUserId, portalRooms.internalUserId),
				eq(licensedLink.tenantId, portalRooms.accountTenantId),
				eq(licensedLink.kind, 'licensed'),
				isNull(licensedLink.brokenAt)
			)
		)
		.where(
			and(
				eq(portalRooms.internalUserId, userId),
				eq(portalRooms.accountKind, 'licensed'),
				eq(portalRooms.chatType, 'oneOnOne'),
				isNotNull(portalRooms.teamsUserId),
				isNull(portalRooms.encryptedAt),
				isNull(portalRooms.handedToBotAt),
				notExists(
					tx
						.select({ roomId: guestRoom.roomId })
						.from(guestRoom)
						.where(
							and(
								eq(guestRoom.internalUserId, portalRooms.internalUserId),
								eq(guestRoom.teamsUserId, portalRooms.teamsUserId),
								eq(guestRoom.accountKind, 'guest')
							)
						)
				)
			)
		)
		.orderBy(asc(portalRooms.createdAt), asc(portalRooms.roomId));
}

// Offers the chats that a guest account of the user reaches, by tenant, and keeps what the offer
// lists, which replaces the last one of the direct chat.
async function offerChats(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: ReopenCommand,
	words: OfferWords
): Promise<Notice> {
	const chats = (await fetchLicensedChats(tx, command.userId)).map((chat) => ({
		...chat,
		tenant:
			chat.teamsTenantId === null ? null : (allowlist.findTenant(chat.teamsTenantId)?.name ?? null)
	}));
	const reachable = chats
		.filter(({ guestLinkId }) => guestLinkId !== null)
		.sort((one, other) => (one.tenant ?? '').localeCompare(other.tenant ?? ''));
	const offered = reachable.slice(0, REOPEN_OFFER_CHATS);
	const lost = makeChatList(
		chats.filter(({ guestLinkId }) => guestLinkId === null),
		NAMED_LOST_CHATS
	);
	await tx.delete(reopenOffers).where(eq(reopenOffers.roomId, command.roomId));
	if (offered.length === 0) return { kind: 'reopenNothing', lost };
	await tx.insert(reopenOffers).values({
		roomId: command.roomId,
		matrixUserId: command.userId,
		rooms: offered.map(({ roomId }) => roomId),
		...words
	});
	return {
		kind: 'reopenOffer',
		chats: makeChatList(reachable, REOPEN_OFFER_CHATS),
		lost,
		...words,
		tellsOldChats: offered.some(({ licensedLinkId }) => licensedLinkId !== null)
	};
}

// The first chats of a list, and how many more it holds.
export function makeChatList(
	chats: readonly { readonly roomId: string; readonly tenant: string | null }[],
	maxCount: number
): ChatList {
	return {
		chats: chats.slice(0, maxCount).map(({ roomId, tenant }) => ({ roomId, tenant })),
		more: Math.max(0, chats.length - maxCount)
	};
}

// The offer of the direct chat that waits for its answer still, locked, so that two answers applied
// at once queue its chats once.
async function lockOffer(
	tx: DatabaseTransaction,
	{ roomId, userId }: ReopenCommand
): Promise<typeof reopenOffers.$inferSelect | null> {
	const [offer] = await tx
		.select()
		.from(reopenOffers)
		.where(
			and(
				eq(reopenOffers.roomId, roomId),
				eq(reopenOffers.matrixUserId, userId),
				gt(reopenOffers.offeredAt, sql`now() - make_interval(secs => ${OFFER_LIFETIME_SECONDS})`)
			)
		)
		.for('update');
	return offer ?? null;
}

// Queues the chats that the user picked by their numbers in the offer, or all of them for null, and
// ends the offer. An answer to no offer that waits, or to one whose every chat went on or lost its
// guest account since, gets a new offer and confirms nothing: the user confirms what they read.
async function confirmOffer(
	tx: DatabaseTransaction,
	allowlist: Allowlist,
	command: ReopenCommand,
	numbers: readonly number[] | null
): Promise<Notice> {
	const offer = await lockOffer(tx, command);
	if (offer === null) return offerChats(tx, allowlist, command, NO_WORDS);
	const { rooms, newWordsEventId, oldWordsEventId } = offer;
	if (numbers?.some((number) => number < 1 || number > rooms.length) === true) {
		return { kind: 'reopenWrongNumber', count: rooms.length };
	}
	const picked = numbers === null ? null : new Set(numbers);
	const pickedRooms = rooms.filter((_, index) => picked === null || picked.has(index + 1));
	const chats = new Map(
		(await fetchLicensedChats(tx, command.userId)).map((chat) => [chat.roomId, chat])
	);
	const requestId = randomUUID();
	const reopenings = pickedRooms.flatMap((oldRoomId) => {
		const chat = chats.get(oldRoomId);
		if (chat === undefined || chat.guestLinkId === null || chat.teamsUserId === null) return [];
		return [
			{
				requestId,
				matrixUserId: command.userId,
				roomId: command.roomId,
				linkId: chat.guestLinkId,
				teamsUserId: chat.teamsUserId,
				oldRoomId,
				newWordsEventId,
				oldWordsEventId
			}
		];
	});
	if (reopenings.length === 0) return offerChats(tx, allowlist, command, NO_WORDS);
	await tx.insert(chatReopenings).values(reopenings);
	await tx.delete(reopenOffers).where(eq(reopenOffers.roomId, command.roomId));
	return { kind: 'reopenStarted', count: reopenings.length };
}
