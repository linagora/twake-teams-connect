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
import type { Notice, SignInUrls } from '../../notices.js';
import {
	findAllowedTenant,
	listPreparingTenants,
	type AllowedUser,
	type Allowlist
} from '../link/allowlist.js';
import { links } from '../link/schema.js';
import { saveSignInUrl } from '../link/sign-in-urls.js';
import { botDirectChats, preparationNotices, signInOffers } from './schema.js';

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

// What one message of the bot to a user says of their tenants (#37, #386). The first message gives
// the sign-in URL of each tenant whose account is ready and says that the access to each of the
// others is being prepared. Later, a message gives the URL of tenants added to the user's entry, or
// of tenants that the bot told them were being prepared and that are ready now; and another says,
// once, that the access to tenants named since is being prepared.
interface PlannedMessage {
	readonly kind: 'firstSignInUrls' | 'addedSignInUrls' | 'readySignInUrls' | 'tenantsBeingPrepared';
	// The tenants whose sign-in URL the message gives.
	readonly offered: readonly Tenant[];
	// The tenants whose access it says is being prepared.
	readonly preparing: readonly Tenant[];
}

// The room the bot writes its messages to a user in. opened: the bot just opened it, as the user's direct chat
// with it from now on. replacesEncryptedChat: it opened it for a user whose direct chat is
// encrypted, as the check of #271 does, and says why there.
interface MessageRoom {
	readonly roomId: string;
	readonly opened: boolean;
	readonly replacesEncryptedChat: boolean;
}

export interface EndsDeps {
	readonly database: DatabaseHandle;
	readonly allowlist: Allowlist;
	readonly logger: Logger;
}

// Ends each offer and each notice of a preparation that the allowlist no longer holds, as it no
// longer names the user or their entry no longer names the tenant, so that a user or a tenant named
// again is offered, or told of, again. It runs when the bridge starts, before it takes any request,
// as the end of the links the allowlist no longer allows does: the bridge reads its allowlist only
// then, and the platform starts it again at each change, so that the next pass finds the offers and
// the notices as the allowlist leaves them.
export async function endOffersAndNoticesTheAllowlistNoLongerNames(deps: EndsDeps): Promise<void> {
	const offers = await endRowsTheAllowlistNoLongerNames(deps, signInOffers);
	const notices = await endRowsTheAllowlistNoLongerNames(deps, preparationNotices);
	if (offers > 0) {
		deps.logger.info({ offers }, 'sign-in offers the allowlist no longer holds ended');
	}
	if (notices > 0) {
		deps.logger.info({ notices }, 'preparation notices the allowlist no longer holds ended');
	}
}

// The tables that keep what the bot wrote to a user about a tenant, by the user and the tenant, until
// the allowlist stops naming the tenant for the user.
type WrittenTable = typeof signInOffers | typeof preparationNotices;

async function endRowsTheAllowlistNoLongerNames(
	deps: EndsDeps,
	table: WrittenTable
): Promise<number> {
	const { db } = deps.database;
	const open = await db
		.select({ userId: table.matrixUserId, tenantId: table.tenantId })
		.from(table)
		.where(isNull(table.endedAt));
	const dropped = open.filter(
		({ userId, tenantId }) => findAllowedTenant(deps.allowlist, userId, tenantId) === null
	);
	for (const [userId, tenantIds] of groupTenantIds(dropped)) {
		await db
			.update(table)
			.set({ endedAt: sql`now()` })
			.where(
				and(
					isNull(table.endedAt),
					eq(table.matrixUserId, userId),
					inArray(table.tenantId, [...tenantIds])
				)
			);
	}
	return dropped.length;
}

// What a pass knows of the people it looks at, read once.
interface Knowledge {
	// Each user's latest direct chat with the bot, where it reads their commands.
	readonly latestChatIds: ReadonlyMap<string, string>;
	// Each user's links, broken or not: a tenant with a link needs no sign-in URL, and is never being
	// prepared.
	readonly linkedTenantIds: ReadonlyMap<string, ReadonlySet<string>>;
	// The tenants whose sign-in URL the bot offered each user, and the allowlist still names for them.
	readonly offeredTenantIds: ReadonlyMap<string, ReadonlySet<string>>;
	// The tenants the bot told each user that their access is being prepared, which the allowlist
	// still names for them.
	readonly toldTenantIds: ReadonlyMap<string, ReadonlySet<string>>;
	// The users the bot wrote to at some time, by an offer or a notice, whether it ended or not: what it
	// writes them next is not a first message.
	readonly writtenUserIds: ReadonlySet<string>;
}

// The bridge bot writes first (#37). For each internal user the allowlist names, it offers the
// sign-in URL of each tenant of their entry that has no link, whose access is not being prepared and
// that it did not offer them yet, in their latest direct chat with it, the existing one, or in a
// chat it opens when they have none, once their Matrix account exists, unencrypted as
// `gateway.createBotDirectChat` makes it. A latest chat that is encrypted, where the bot can neither
// read nor write usefully, gets another that the bot opens, as the check of #271 does, and says why
// there. The pass reads the encryption itself, since the chats recorded before that check have
// none; one it meets in the few seconds before the check of a new chat ran gets a chat from the
// pass and another from the check.
//
// To a user it never wrote to, the message is the first message, which tells that they may link
// and what a link lets the bridge do in their name. Later, for a tenant added to their entry, newly
// declared, or named again after the allowlist dropped it, it holds that tenant's URL only.
//
// A tenant whose access is being prepared for the user, which the allowlist says and where the user
// has no link, gets no URL: the bot tells them once, in the first message or in one of its own, that
// the access is being prepared and that it writes again, then gives the URL once, in a message of its
// own, when the account is ready. A tenant offered before it was being prepared is not told: each
// message is written once for a user and a tenant, whatever the allowlist then says, until it stops
// naming them (docs/decisions.md, 2026-12-25).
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
	const notices = await db
		.select({
			userId: preparationNotices.matrixUserId,
			tenantId: preparationNotices.tenantId,
			endedAt: preparationNotices.endedAt
		})
		.from(preparationNotices);
	return {
		// Oldest first: a user's later chat replaces their earlier one.
		latestChatIds: new Map(chats.map(({ userId, roomId }) => [userId, roomId])),
		linkedTenantIds: groupTenantIds(linked),
		offeredTenantIds: groupTenantIds(offers.filter(({ endedAt }) => endedAt === null)),
		toldTenantIds: groupTenantIds(notices.filter(({ endedAt }) => endedAt === null)),
		writtenUserIds: new Set([...offers, ...notices].map(({ userId }) => userId))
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
		return await writeTo(deps, knowledge, user);
	} catch (error: unknown) {
		reportError(deps.logger, error, {}, 'bridge bot first message failed');
		return 'failed';
	}
}

async function writeTo(
	deps: FirstMessageDeps,
	knowledge: Knowledge,
	user: AllowedUser
): Promise<Outcome> {
	const messages = planMessages(knowledge, user);
	if (messages.length === 0) return 'nothing';
	const chatId = knowledge.latestChatIds.get(user.matrixUserId) ?? null;
	if (chatId === null) return writeInNewChat(deps, user, messages, false);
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
		? writeInNewChat(deps, user, messages, true)
		: queueMessages(deps, user, messages, {
				roomId: chatId,
				opened: false,
				replacesEncryptedChat: false
			});
}

// What the bot has yet to write a user, in the order it writes it, from what it wrote them before.
// A tenant is offered, or told of, once: a tenant with a link, broken or not, needs neither, and one
// that the bot offered needs no more, whether its access is being prepared now or not.
function planMessages(knowledge: Knowledge, user: AllowedUser): readonly PlannedMessage[] {
	const userId = user.matrixUserId;
	const linked = knowledge.linkedTenantIds.get(userId) ?? new Set<string>();
	const offered = knowledge.offeredTenantIds.get(userId) ?? new Set<string>();
	const told = knowledge.toldTenantIds.get(userId) ?? new Set<string>();
	const offers = user.tenants.filter(
		({ id }) => !linked.has(id) && !offered.has(id) && !user.preparingTenantIds.has(id)
	);
	const notices = listPreparingTenants(user, linked).filter(
		({ id }) => !offered.has(id) && !told.has(id)
	);
	if (!knowledge.writtenUserIds.has(userId)) {
		return offers.length === 0 && notices.length === 0
			? []
			: [{ kind: 'firstSignInUrls', offered: offers, preparing: notices }];
	}
	return [
		...(offers.length === 0
			? []
			: [
					{
						// What the person was told was being prepared is ready now, and nothing else.
						kind: offers.every(({ id }) => told.has(id)) ? 'readySignInUrls' : 'addedSignInUrls',
						offered: offers,
						preparing: []
					} satisfies PlannedMessage
				]),
		...(notices.length === 0
			? []
			: [
					{ kind: 'tenantsBeingPrepared', offered: [], preparing: notices } satisfies PlannedMessage
				])
	];
}

// In a chat the bot opens with the user: for a user with no chat with it, whose Matrix account must
// exist, or for one whose latest chat is encrypted, who has an account since they made that chat.
async function writeInNewChat(
	deps: FirstMessageDeps,
	user: AllowedUser,
	messages: readonly PlannedMessage[],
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
	return queueMessages(deps, user, messages, {
		roomId: opened.value,
		opened: true,
		replacesEncryptedChat
	});
}

// Records the offers and the notices and queues the messages in one transaction: the outbox entry
// that carries the URLs holds them only until the homeserver took the message, and a restart or a
// crash before the commit leaves nothing recorded and nothing queued, for the next pass to do again.
// A failure leaves a chat the bot just opened empty with its invite, and the next pass opens
// another, as for a portal room.
async function queueMessages(
	deps: FirstMessageDeps,
	user: AllowedUser,
	messages: readonly PlannedMessage[],
	room: MessageRoom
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
			for (const message of messages) {
				await queueMessage(tx, deps, user, message, roomId);
			}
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
		{
			roomId,
			kinds: messages.map(({ kind }) => kind),
			offered: messages.reduce((count, { offered }) => count + offered.length, 0),
			preparing: messages.reduce((count, { preparing }) => count + preparing.length, 0),
			opened: room.opened
		},
		'bridge bot messages queued'
	);
	return 'written';
}

// One message: a sign-in URL for each tenant it offers, which confirms its link in the room, the
// record of each offer and of each notice, and the notice itself.
async function queueMessage(
	tx: DatabaseTransaction,
	deps: FirstMessageDeps,
	user: AllowedUser,
	message: PlannedMessage,
	roomId: string
): Promise<void> {
	const urls: SignInUrls = [];
	for (const tenant of message.offered) {
		const owner = { matrixUserId: user.matrixUserId, tenantId: tenant.id, roomId };
		urls.push({ tenant: tenant.name, url: await saveSignInUrl(tx, deps.publicUrl, owner) });
	}
	await saveOffers(tx, user.matrixUserId, message.offered);
	await saveNotices(tx, user.matrixUserId, message.preparing);
	await enqueueHomeserverAction(tx, {
		kind: 'notice',
		roomId,
		notice: makeNotice(message, urls),
		audience: { kind: 'person', matrixUserId: user.matrixUserId }
	});
}

function makeNotice(message: PlannedMessage, urls: SignInUrls): Notice {
	const preparing = message.preparing.map(({ name }) => name);
	switch (message.kind) {
		case 'firstSignInUrls':
			return { kind: message.kind, urls, preparing };
		case 'addedSignInUrls':
		case 'readySignInUrls':
			return { kind: message.kind, urls };
		case 'tenantsBeingPrepared':
			return { kind: message.kind, tenants: preparing };
	}
}

// A tenant offered again after the allowlist stopped naming it starts anew.
async function saveOffers(
	tx: DatabaseTransaction,
	userId: string,
	tenants: readonly Tenant[]
): Promise<void> {
	if (tenants.length === 0) return;
	await tx
		.insert(signInOffers)
		.values(tenants.map(({ id }) => ({ matrixUserId: userId, tenantId: id })))
		.onConflictDoUpdate({
			target: [signInOffers.matrixUserId, signInOffers.tenantId],
			set: { offeredAt: sql`now()`, endedAt: null }
		});
}

// A tenant told of again after the allowlist stopped naming it starts anew, as an offer does.
async function saveNotices(
	tx: DatabaseTransaction,
	userId: string,
	tenants: readonly Tenant[]
): Promise<void> {
	if (tenants.length === 0) return;
	await tx
		.insert(preparationNotices)
		.values(tenants.map(({ id }) => ({ matrixUserId: userId, tenantId: id })))
		.onConflictDoUpdate({
			target: [preparationNotices.matrixUserId, preparationNotices.tenantId],
			set: { toldAt: sql`now()`, endedAt: null }
		});
}

// A homeserver failure names no user, room or message: its status and errcode are all the log holds.
function logFailure(deps: FirstMessageDeps, failure: HomeserverFailure, message: string): void {
	deps.logger.warn(makeFailureIds(failure, {}), message);
}
