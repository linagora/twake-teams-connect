import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

import type { Tenant } from '../../config.js';
import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import { enqueueHomeserverAction } from '../../homeserver/outbox.js';
import type { DatabaseHandle, DatabaseTransaction } from '../../infra/db.js';
import { reportError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { SignInUrls } from '../../notices.js';
import { findAllowedTenant, type AllowedUser, type Allowlist } from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { saveSignInUrl } from '../link/sign-in-urls.js';
import { botDirectChats, signInOffers } from './schema.js';

const FIRST_MESSAGE_LOCK = 'twake-teams-connect:bot-first-messages';
const CHECKED = 'bridge bot first messages checked';

export interface FirstMessageDeps {
	readonly database: DatabaseHandle;
	readonly gateway: HomeserverGateway;
	readonly allowlist: Allowlist;
	// Where browsers reach the bridge, which the sign-in URLs are under.
	readonly publicUrl: string;
	readonly logger: Logger;
	// How long after a look the bot looks again for the Matrix accounts that did not exist yet.
	readonly lookupIntervalMs: number;
	readonly stuckAfterMs: number;
	readonly onNoticeQueued: () => void;
}

// What became of one allowlisted internal user in a pass: written to; with nothing to offer;
// without a Matrix account yet; or failed, which the next pass tries again.
type Outcome = 'written' | 'nothing' | 'absent' | 'failed';

// The two messages that carry sign-in offers: the first one, and one for the tenants added later.
type OfferMessageKind = 'firstSignInUrls' | 'addedSignInUrls';

// What the bot offers a user: the tenants whose sign-in URL it writes them, in which message.
interface Offer {
	readonly kind: OfferMessageKind;
	readonly tenants: readonly Tenant[];
}

// The room the bot writes an offer in. opened: the bot just opened it, as the user's direct chat
// with it from now on. replacesEncryptedChat: it opened it for a user whose direct chat is
// encrypted, as the check of #271 does, and says why there.
interface OfferRoom {
	readonly roomId: string;
	readonly opened: boolean;
	readonly replacesEncryptedChat: boolean;
}

export interface OfferEndsDeps {
	readonly database: DatabaseHandle;
	readonly allowlist: Allowlist;
	readonly logger: Logger;
}

// Ends each offer the allowlist no longer holds, as it no longer names the user or their entry no
// longer names the tenant, so that a user or a tenant named again is offered again. It runs when
// the bridge starts, before it takes any request, as the end of the links the allowlist no longer
// allows does: the bridge reads its allowlist only then, and the platform starts it again at each
// change, so that the next pass finds the offers as the allowlist leaves them.
export async function endOffersTheAllowlistNoLongerNames(deps: OfferEndsDeps): Promise<void> {
	const { db } = deps.database;
	const open = await db
		.select({ userId: signInOffers.matrixUserId, tenantId: signInOffers.tenantId })
		.from(signInOffers)
		.where(isNull(signInOffers.endedAt));
	const dropped = open.filter(
		({ userId, tenantId }) => findAllowedTenant(deps.allowlist, userId, tenantId) === null
	);
	for (const [userId, tenantIds] of groupTenantIds(dropped)) {
		await db
			.update(signInOffers)
			.set({ endedAt: sql`now()` })
			.where(
				and(
					isNull(signInOffers.endedAt),
					eq(signInOffers.matrixUserId, userId),
					inArray(signInOffers.tenantId, [...tenantIds])
				)
			);
	}
	if (dropped.length > 0) {
		deps.logger.info(
			{ offers: dropped.length },
			'sign-in offers the allowlist no longer holds ended'
		);
	}
}

// What a pass knows of the people it looks at, read once.
interface Knowledge {
	// Each user's latest direct chat with the bot, where it reads their commands.
	readonly latestChatIds: ReadonlyMap<string, string>;
	// Each user's links, broken or not: a tenant with a link needs no sign-in URL.
	readonly linkedTenantIds: ReadonlyMap<string, ReadonlySet<string>>;
	// The tenants whose sign-in URL the bot offered each user, and the allowlist still names for them.
	readonly offeredTenantIds: ReadonlyMap<string, ReadonlySet<string>>;
	// The users the bot offered a sign-in URL at some time, whether the offer ended or not.
	readonly offeredUserIds: ReadonlySet<string>;
}

// The bridge bot writes first (#37). For each internal user the allowlist names, it offers the
// sign-in URL of each tenant of their entry that has no link and that it did not offer them yet, in
// their latest direct chat with it, the existing one, or in a chat it opens when they have none,
// once their Matrix account exists, unencrypted as `gateway.createBotDirectChat` makes it. A latest
// chat that is encrypted, where the bot can neither read nor write usefully, gets another that the
// bot opens, as the check of #271 does, and says why there. The pass reads the encryption itself,
// since the chats recorded before that check have none; one it meets in the few seconds before the
// check of a new chat ran gets a chat from the pass and another from the check.
//
// To a user it never offered a sign-in URL, the message is the first message, which tells that
// they may link and what a link lets the bridge do in their name. Later, for a tenant added to
// their entry, newly declared, or named again after the allowlist dropped it, it holds that
// tenant's URL only.
//
// A pass runs when the bridge starts, then every `lookupIntervalMs`, for the Matrix accounts that
// did not exist yet: Twake Chat makes one when its user first signs in (ADR 057). What a pass
// fails to do for a user waits for the next one.
export function makeFirstMessageWorker(deps: FirstMessageDeps): Worker {
	// Where the next pass starts in the allowlist: after the last user of a pass that ran out of
	// time, so that the users at its end are not left behind by those whose accounts it looks for
	// again each time.
	let resumeAt = 0;
	const worker: Worker = makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: FIRST_MESSAGE_LOCK,
		pollIntervalMs: deps.lookupIntervalMs,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'bridge bot first messages pass failed',
		runPass: async (isStopping) => {
			// The first pass may come before any readiness check registered the bot, which the
			// homeserver serves a profile for, and which invites with its name.
			const ensured = await deps.gateway.ensureBot();
			if (!ensured.ok) {
				logFailure(deps, ensured.failure, 'bridge bot could not register');
				return;
			}
			const isOver = makePassDeadline(deps.stuckAfterMs, isStopping);
			const tally: Record<Outcome, number> = {
				written: 0,
				nothing: 0,
				absent: 0,
				failed: 0
			};
			const knowledge = await fetchKnowledge(deps.database);
			const users = deps.allowlist.listUsers().slice(resumeAt);
			let handled = 0;
			for (const user of users) {
				if (isOver()) break;
				tally[await handleUser(deps, knowledge, user)] += 1;
				handled += 1;
			}
			const left = users.length - handled;
			deps.logger.debug({ ...tally, left }, CHECKED);
			resumeAt = left === 0 ? 0 : resumeAt + handled;
			// A pass that ran out of time goes on at once rather than an interval later.
			if (left > 0) worker.wake();
		}
	});
	return worker;
}

// The reads follow one another, on one connection of the pool, which the bridge's workers share.
async function fetchKnowledge(database: DatabaseHandle): Promise<Knowledge> {
	const { db } = database;
	const chats = await db
		.select({ userId: botDirectChats.userId, roomId: botDirectChats.roomId })
		.from(botDirectChats)
		.orderBy(botDirectChats.openedAt);
	const linked = await db
		.select({ userId: links.matrixUserId, tenantId: links.tenantId })
		.from(links);
	const offers = await db
		.select({
			userId: signInOffers.matrixUserId,
			tenantId: signInOffers.tenantId,
			endedAt: signInOffers.endedAt
		})
		.from(signInOffers);
	return {
		// Oldest first: a user's later chat replaces their earlier one.
		latestChatIds: new Map(chats.map(({ userId, roomId }) => [userId, roomId])),
		linkedTenantIds: groupTenantIds(linked),
		offeredTenantIds: groupTenantIds(offers.filter(({ endedAt }) => endedAt === null)),
		offeredUserIds: new Set(offers.map(({ userId }) => userId))
	};
}

function groupTenantIds(
	rows: readonly { readonly userId: string; readonly tenantId: string }[]
): Map<string, Set<string>> {
	const byUser = new Map<string, Set<string>>();
	for (const { userId, tenantId } of rows) {
		byUser.set(userId, (byUser.get(userId) ?? new Set()).add(tenantId));
	}
	return byUser;
}

// A failure of one user's turn is reported and leaves the others to theirs: the next pass tries it
// again.
async function handleUser(
	deps: FirstMessageDeps,
	knowledge: Knowledge,
	user: AllowedUser
): Promise<Outcome> {
	try {
		return await offerTo(deps, knowledge, user);
	} catch (error: unknown) {
		reportError(deps.logger, error, {}, 'bridge bot first message failed');
		return 'failed';
	}
}

async function offerTo(
	deps: FirstMessageDeps,
	knowledge: Knowledge,
	user: AllowedUser
): Promise<Outcome> {
	const userId = user.matrixUserId;
	const linked = knowledge.linkedTenantIds.get(userId) ?? new Set<string>();
	const offered = knowledge.offeredTenantIds.get(userId) ?? new Set<string>();
	const tenants = user.tenants.filter(({ id }) => !linked.has(id) && !offered.has(id));
	if (tenants.length === 0) return 'nothing';
	const offer: Offer = {
		kind: knowledge.offeredUserIds.has(userId) ? 'addedSignInUrls' : 'firstSignInUrls',
		tenants
	};
	const chatId = knowledge.latestChatIds.get(userId) ?? null;
	if (chatId === null) return writeInNewChat(deps, user, offer, false);
	const encrypted = await deps.gateway.isRoomEncrypted(null, chatId);
	if (!encrypted.ok) {
		logFailure(
			deps,
			encrypted.failure,
			'bridge bot could not read whether a direct chat is encrypted'
		);
		return 'failed';
	}
	return encrypted.value
		? writeInNewChat(deps, user, offer, true)
		: queueOffer(deps, user, offer, {
				roomId: chatId,
				opened: false,
				replacesEncryptedChat: false
			});
}

// In a chat the bot opens with the user: for a user with no chat with it, whose Matrix account must
// exist, or for one whose latest chat is encrypted, who has an account since they made that chat.
async function writeInNewChat(
	deps: FirstMessageDeps,
	user: AllowedUser,
	offer: Offer,
	replacesEncryptedChat: boolean
): Promise<Outcome> {
	if (!replacesEncryptedChat) {
		const account = await deps.gateway.hasMatrixAccount(user.matrixUserId);
		if (!account.ok) {
			logFailure(
				deps,
				account.failure,
				'bridge bot could not tell whether a Matrix account exists'
			);
			return 'failed';
		}
		if (!account.value) return 'absent';
	}
	const opened = await deps.gateway.createBotDirectChat(user.matrixUserId);
	if (!opened.ok) {
		logFailure(deps, opened.failure, 'bridge bot could not open a direct chat');
		return 'failed';
	}
	return queueOffer(deps, user, offer, {
		roomId: opened.value,
		opened: true,
		replacesEncryptedChat
	});
}

// Records the offer and queues the message in one transaction: the outbox entry that carries the
// URLs holds them only until the homeserver took the message. A failure leaves a chat the bot just
// opened empty with its invite, and the next pass opens another, as for a portal room.
async function queueOffer(
	deps: FirstMessageDeps,
	user: AllowedUser,
	offer: Offer,
	room: OfferRoom
): Promise<Outcome> {
	const { roomId } = room;
	try {
		await deps.database.db.transaction(async (tx) => {
			// The chat is the user's direct chat with the bot, where it reads their commands, and the
			// one where it confirms their links.
			if (room.opened) {
				await tx
					.insert(botDirectChats)
					.values({ roomId, userId: user.matrixUserId })
					.onConflictDoNothing();
			}
			await queueSignInUrls(tx, deps, user, offer, roomId);
			if (room.replacesEncryptedChat) {
				await enqueueHomeserverAction(tx, {
					kind: 'notice',
					roomId,
					notice: { kind: 'unencryptedDirectChat' },
					audience: { kind: 'person', matrixUserId: user.matrixUserId }
				});
			}
		});
	} catch (error: unknown) {
		reportError(deps.logger, error, { roomId }, 'bridge bot first message not queued');
		return 'failed';
	}
	deps.onNoticeQueued();
	deps.logger.info(
		{ roomId, kind: offer.kind, tenants: offer.tenants.length, opened: room.opened },
		'bridge bot sign-in offers queued'
	);
	return 'written';
}

// A sign-in URL for each tenant, which confirms its link in the room, and the record of the offer.
async function queueSignInUrls(
	tx: DatabaseTransaction,
	deps: FirstMessageDeps,
	user: AllowedUser,
	offer: Offer,
	roomId: string
): Promise<void> {
	const urls: SignInUrls = [];
	for (const tenant of offer.tenants) {
		const owner = { matrixUserId: user.matrixUserId, tenantId: tenant.id, roomId };
		urls.push({ tenant: tenant.name, url: await saveSignInUrl(tx, deps.publicUrl, owner) });
	}
	await saveOffers(tx, user.matrixUserId, offer.tenants);
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId,
		notice: { kind: offer.kind, urls },
		audience: { kind: 'person', matrixUserId: user.matrixUserId }
	});
}

// A tenant offered again after the allowlist stopped naming it starts anew.
async function saveOffers(
	tx: DatabaseTransaction,
	userId: string,
	tenants: readonly Tenant[]
): Promise<void> {
	await tx
		.insert(signInOffers)
		.values(tenants.map(({ id }) => ({ matrixUserId: userId, tenantId: id })))
		.onConflictDoUpdate({
			target: [signInOffers.matrixUserId, signInOffers.tenantId],
			set: { offeredAt: sql`now()`, endedAt: null }
		});
}

// A homeserver failure names no user, room or message: its status and errcode are all the log holds.
function logFailure(deps: FirstMessageDeps, failure: HomeserverFailure, message: string): void {
	deps.logger.warn(makeFailureIds(failure, {}), message);
}
