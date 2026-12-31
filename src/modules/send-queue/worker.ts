import { setTimeout as sleep } from 'node:timers/promises';
import { and, eq, lte, ne, sql } from 'drizzle-orm';

import type { RetrySettings } from '../../config.js';
import {
	findOutgoingChange,
	findOutgoingMessage,
	stripReplyFallback,
	type MatrixImage,
	type MatrixMedia,
	type MatrixPoll,
	type MessageText,
	type OutgoingChange
} from '../../homeserver/events.js';
import {
	makeFailureIds,
	makeGhostReader,
	type HomeserverFailure,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import { enqueueHomeserverAction, type HomeserverAction } from '../../homeserver/outbox.js';
import type { Language } from '../../i18n/languages.js';
import { withAdvisoryLock, type DatabaseHandle } from '../../infra/db.js';
import { reportError, type LogIds } from '../../infra/errors.js';
import { withLogContext } from '../../infra/logger.js';
import type { Metrics } from '../../infra/metrics.js';
import { handleDueEntries, makePassDeadline, makeWorker, type Worker } from '../../infra/worker.js';
import type { Notice } from '../../notices.js';
import {
	MAX_SENT_IMAGE_BYTES,
	isSameTeamsUser,
	type AdapterFailure,
	type AdapterResult,
	type ImageContent,
	type LinkAccess,
	type SentMessage,
	type ServedFile,
	type TeamsAdapter
} from '../../product/port.js';
import type { BridgeBotRooms } from '../bridging/bot-rooms.js';
import { findLinkInChat, type ChatLinkDeps } from '../bridging/chat-link.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { makeMatrixCorrelationId } from '../bridging/correlation.js';
import { observeCrossing } from '../bridging/crossing.js';
import type { GhostDirectory } from '../bridging/ghosts.js';
import {
	deleteSentReaction,
	fetchMappedTeamsMessageId,
	fetchSentReaction,
	saveMessageMapping,
	saveSentReaction
} from '../bridging/message-map.js';
import { fetchPortalRoom } from '../bridging/portal-room.js';
import { findEmoji } from '../bridging/reactions.js';
import {
	deleteFileUrl,
	describeFileDetails,
	saveFileUrl,
	type FileUrlSettings
} from '../file-urls/urls.js';
import {
	computeNextAttempt,
	countRateLimited,
	countRetry,
	makeFailedCall,
	type TemporaryFailure
} from '../bridging/retry.js';
import type { MessageDirection } from '../bridging/schema.js';
import { fetchGuestRoomUrl } from '../bridging/guest-account-rooms.js';
import type { AccessCache } from '../link/access.js';
import { finishChange, prepareChange, type ChangeEntry, type SentChange } from './changes.js';
import { makeSendPacer, type PacedSend, type SendPacer } from './pacing.js';
import { describePoll } from './poll-text.js';
import { sendQueue, type SendKind, type SendState } from './schema.js';

const SEND_QUEUE_LOCK = 'twake-teams-connect:send-queue-worker';
const BATCH_SIZE = 50;
const POLL_INTERVAL_MS = 1_000;
// A wait for the pace up to this is spent at once, so that the tenant's, 60 ms, never makes a
// message read its chat and its text again.
const LONGEST_PACE_SLEEP_MS = 100;
const TO_TEAMS: MessageDirection = 'matrix_to_teams';

export interface SendQueueWorkerDeps extends ChatLinkDeps {
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
	readonly botRooms: BridgeBotRooms;
	readonly metrics: Metrics;
	readonly homeserverName: string;
	readonly stuckAfterMs: number;
	readonly retries: RetrySettings;
	// The language of what the Teams users of a chat read, as the file details and the text of a poll.
	readonly bridgeLanguage: Language;
	// How long the bridge keeps the ids of a message that crossed, or null for as long as its portal
	// room.
	readonly messageIdRetentionMs: number | null;
	// Null when the bridge admin turned file URLs off.
	readonly fileUrls: FileUrlSettings | null;
	// Wakes the outbox relay once a notice waits there.
	readonly onNoticeQueued: () => void;
}

interface SendEntry {
	readonly eventId: string;
	readonly roomId: string;
	readonly teamsChatId: string;
	readonly kind: SendKind;
	readonly annotatedEventId: string | null;
	readonly sender: string;
	readonly attempts: number;
	readonly queuedAt: Date;
}

// An entry, with the account that reads its event from the homeserver: the ghost of a 1:1's other
// member, or the bridge bot, null, in a group's portal room.
interface EventReader extends SendEntry {
	readonly ghostUserId: string | null;
}

// unknown: the message may be in the chat. link_broken: a broken link of the sender may have been
// the one to send it, which its user mends: no fault of the bridge's.
type NotSentOutcome = 'unsupported' | 'failed' | 'unknown' | 'link_broken';

// The states a pass holds an entry in, from which it moves it on.
type HeldState = Extract<SendState, 'pending' | 'sending'>;

// A message that ends without being sent, or without knowing whether it was.
interface NotSent {
	readonly outcome: NotSentOutcome;
	readonly reason: string;
	readonly ids: LogIds;
	// Whether a notice answers it: a message redacted since, or with no text left, gets none.
	readonly notifies: boolean;
	// The notice that answers it when it says more than its outcome's.
	readonly notice?: Notice;
}

// How a message ends, by outcome: its state, its log line's level, and the notice in reply.
interface Ending {
	readonly state: SendState;
	readonly level: 'error' | 'warn';
	readonly notice: Notice;
}

const ENDINGS: Readonly<Record<NotSentOutcome, Ending>> = {
	failed: { state: 'failed', level: 'error', notice: { kind: 'sendFailed' } },
	unsupported: { state: 'failed', level: 'warn', notice: { kind: 'sendUnsupported' } },
	unknown: { state: 'unknown', level: 'error', notice: { kind: 'sendUnknown' } },
	link_broken: {
		state: 'failed',
		level: 'warn',
		notice: { kind: 'sendLinkBroken', guestRoomUrl: null }
	}
};

// What a send needs, once a link of the sender is found in the chat and the text read again.
type Preparation =
	| ReadySend
	| ({ readonly kind: 'not_sent' } & NotSent)
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

interface ReadySend {
	readonly kind: 'ready';
	readonly linkId: string;
	readonly access: LinkAccess;
	readonly content: SentContent;
	// When its event was posted.
	readonly postedAt: Date;
	readonly ids: LogIds;
}

// The link a send goes through, and when the event it carries was posted.
type SendSource = Pick<ReadySend, 'linkId' | 'access' | 'postedAt'>;

// What a send carries to Teams: a text, a text that replies to a Teams message with a quote of it,
// an image with its caption, a file at its file URL with its caption, a reaction to a Teams
// message, set or taken back, or the edit or the deletion of one.
type SentContent =
	| { readonly kind: 'text'; readonly text: string }
	| { readonly kind: 'reply'; readonly quotedMessageId: string; readonly text: string }
	| { readonly kind: 'image'; readonly image: ImageContent; readonly caption: string }
	| { readonly kind: 'file'; readonly file: ServedFile; readonly caption: string }
	| SentReaction
	| SentChange;

// A reaction to the Teams message of the event it annotates, set, or taken back by the redaction
// of the reaction's event.
interface SentReaction {
	readonly kind: ReactionKind;
	readonly reactionEventId: string;
	readonly messageId: string;
	readonly reactionType: string;
}

type ReactionKind = Extract<SendKind, 'reaction' | 'reaction_removal'>;

// The adapter's operation that sends each content, which names a failed send.
const SEND_OPERATIONS = {
	text: 'sendMessage',
	reply: 'sendReply',
	image: 'sendImage',
	file: 'sendFileUrl',
	reaction: 'setReaction',
	reaction_removal: 'unsetReaction',
	edit: 'editMessage',
	deletion: 'deleteMessage'
} as const satisfies Record<SentContent['kind'], keyof TeamsAdapter>;

// The notice of an entry that did not reach Teams, whatever stopped it, in reply to the event it
// concerns: the event a reaction annotates, since a client shows no reaction event
// (docs/research/2026-12-07-beyond-plain-text.md, C.5), the message an edit or a deletion changes.
// The edit's and the deletion's are those of #160, which a tenant that did not consent to the
// bridge editing and deleting in Teams gets.
const ENTRY_NOTICES: Readonly<Record<Exclude<SendKind, 'message'>, Notice>> = {
	reaction: { kind: 'reactionNotSent' },
	reaction_removal: { kind: 'reactionNotTakenBack' },
	edit: { kind: 'editNotSent' },
	deletion: { kind: 'deletionNotSent' }
};

// What the sends of a pass share. The accesses last the pass; the pacing outlives it.
interface SendPass {
	readonly accesses: AccessCache;
	readonly pacer: SendPacer;
	// Runs a pass once a message that waits for its pace falls due. It only arms a timer, which
	// cannot fail.
	readonly wakeAfter: (delayMs: number) => void;
}

// Sends the queued messages to Teams, each chat's in the order they came, through a link of their
// sender whose Teams account is in the chat, checked on every message, at Graph's pace. An entry
// that cannot be sent yet, or whose send Teams throttled or that stayed in the bridge, waits for
// its next attempt within the retry bounds, and holds back the rest of its chat meanwhile. A
// message that ends unsent, or that may be in the chat, gets a notice in reply.
export function makeSendQueueWorker(deps: SendQueueWorkerDeps): Worker {
	const pacer = makeSendPacer();
	const worker: Worker = makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: SEND_QUEUE_LOCK,
		pollIntervalMs: POLL_INTERVAL_MS,
		stuckAfterMs: deps.stuckAfterMs,
		failureMessage: 'send queue pass failed',
		runPass: async (isStopping) => {
			const pass: SendPass = {
				accesses: new Map(),
				pacer,
				wakeAfter: (delayMs) => {
					setTimeout(() => worker.wake(), delayMs).unref();
				}
			};
			await handleDueEntries(
				() => fetchDueChatHeads(deps),
				(entry) =>
					withLogContext({ correlationId: makeMatrixCorrelationId(entry.eventId) }, () =>
						sendEntry(deps, entry, pass)
					),
				makePassDeadline(deps.stuckAfterMs, isStopping)
			);
		}
	});
	return worker;
}

// A message left sending by a process that stopped, or met an error, before Teams' answer was
// recorded may be in the chat: at startup, before the workers run, it turns unknown, with the
// notice in reply to its message, and is never sent again (#8). A reaction left sending goes
// again: setting or taking back a reaction twice leaves Teams as once (INFERENCE). So does an
// edit, which leaves the message with the same text, and a deletion, which counts as done for a
// message deleted already (#404). The settling waits for the send queue's lock, which a pass holds
// while its sends are in flight, so that it leaves alone an entry another process is sending,
// however many processes run.
export async function settleInterruptedSends(deps: SendQueueWorkerDeps): Promise<void> {
	const { state, level, notice } = ENDINGS.unknown;
	const settled = await withAdvisoryLock(deps.database.sql, SEND_QUEUE_LOCK, () =>
		deps.database.db.transaction(async (tx) => {
			await tx
				.update(sendQueue)
				.set({ state: 'pending' })
				.where(and(eq(sendQueue.state, 'sending'), ne(sendQueue.kind, 'message')));
			const entries = await tx
				.update(sendQueue)
				.set({ state })
				.where(eq(sendQueue.state, 'sending'))
				.returning({
					eventId: sendQueue.eventId,
					roomId: sendQueue.roomId,
					sender: sendQueue.sender
				});
			for (const { eventId, roomId, sender } of entries) {
				const action: HomeserverAction = {
					kind: 'notice',
					roomId,
					notice,
					audience: { kind: 'person', matrixUserId: sender },
					inReplyTo: eventId
				};
				await enqueueHomeserverAction(tx, action);
			}
			return entries;
		})
	);
	if (settled.length === 0) return;
	deps.onNoticeQueued();
	for (const ids of settled) {
		deps.metrics.messages.inc({ direction: TO_TEAMS, outcome: 'unknown' });
		deps.logger[level](
			{ ...ids, outcome: 'unknown', reason: 'sending at startup' },
			'message not sent'
		);
	}
}

export async function countWaitingMessages(database: DatabaseHandle): Promise<number> {
	const [waiting] = await database.db
		.select({ count: sql<number>`count(*)::int` })
		.from(sendQueue)
		.where(eq(sendQueue.state, 'pending'));
	return waiting?.count ?? 0;
}

async function fetchDueChatHeads(deps: SendQueueWorkerDeps): Promise<SendEntry[]> {
	const { db } = deps.database;
	const heads = db
		.selectDistinctOn([sendQueue.teamsChatId], {
			eventId: sendQueue.eventId,
			position: sendQueue.position,
			roomId: sendQueue.roomId,
			teamsChatId: sendQueue.teamsChatId,
			kind: sendQueue.kind,
			annotatedEventId: sendQueue.annotatedEventId,
			sender: sendQueue.sender,
			attempts: sendQueue.attempts,
			queuedAt: sendQueue.queuedAt,
			nextAttemptAt: sendQueue.nextAttemptAt
		})
		.from(sendQueue)
		.where(eq(sendQueue.state, 'pending'))
		.orderBy(sendQueue.teamsChatId, sendQueue.position)
		.as('heads');
	return db
		.select({
			eventId: heads.eventId,
			roomId: heads.roomId,
			teamsChatId: heads.teamsChatId,
			kind: heads.kind,
			annotatedEventId: heads.annotatedEventId,
			sender: heads.sender,
			attempts: heads.attempts,
			queuedAt: heads.queuedAt
		})
		.from(heads)
		.where(lte(heads.nextAttemptAt, sql`now()`))
		.orderBy(heads.position)
		.limit(BATCH_SIZE);
}

// The send holds the chat's lock until its message is mapped. Its logs name the portal room, not
// the chat: a 1:1's id reads like an email address. The chat's pace is known before the message is
// prepared, its link's and its tenant's only after.
async function sendEntry(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	pass: SendPass
): Promise<void> {
	const ids: LogIds = { eventId: entry.eventId, roomId: entry.roomId };
	try {
		const computeChatWaitMs = (): number => pass.pacer.computeChatWaitMs(entry.teamsChatId);
		if (!(await waitOrDefer(deps, entry, pass, computeChatWaitMs, ids))) return;
		await withChatLock(deps.database, entry.teamsChatId, async () => {
			const prepared = await prepareSend(deps, entry, pass.accesses, ids);
			if (prepared.kind === 'postponed') {
				await postpone(deps, entry, 'pending', prepared.cause, prepared.ids);
				return;
			}
			if (prepared.kind === 'not_sent') {
				await finishNotSent(deps, entry, 'pending', prepared);
				return;
			}
			const paced: PacedSend = {
				teamsChatId: entry.teamsChatId,
				linkId: prepared.linkId,
				tenantId: prepared.access.tenantId
			};
			const computeWaitMs = (): number => pass.pacer.computeWaitMs(paced);
			if (!(await waitOrDefer(deps, entry, pass, computeWaitMs, prepared.ids))) return;
			if (!(await markSending(deps, entry))) return;
			const { content } = prepared;
			if (isReactionContent(content)) {
				const changed = await changeReaction(deps, pass.pacer, paced, prepared.access, content);
				if (changed.ok) await finishReaction(deps, entry, prepared.linkId, content, prepared.ids);
				else await endFailedSend(deps, entry, content, changed, prepared.ids);
				return;
			}
			if (isChangeContent(content)) {
				const changed = await callChange(deps, pass.pacer, paced, prepared.access, content);
				// A deletion of a message that Teams no longer holds is done.
				const isDone =
					changed.ok || (content.kind === 'deletion' && changed.failure === 'NOT_FOUND');
				if (isDone) {
					await finishChange(deps, changeEntry(entry), prepared.access, content, prepared.ids);
				} else {
					await endFailedSend(deps, entry, content, changed, prepared.ids);
				}
				return;
			}
			const sent = await sendAndRecord(deps, pass.pacer, paced, prepared.access, content);
			if (sent.ok) await finishSent(deps, entry, sent.value.id, prepared);
			else await endFailedSend(deps, entry, content, sent, prepared.ids);
		});
	} catch (error: unknown) {
		reportError(deps.logger, error, ids, 'send failed');
		await postpone(deps, entry, 'pending', { reason: 'error', call: null }, ids);
	}
}

// A send Teams throttled, or whose request stayed in the bridge, took no effect and goes again;
// one that may be in the chat is never sent again (#9). One whose access token Microsoft refused
// broke its link, which its user mends.
function computeSendFailureOutcome(failure: AdapterFailure): 'retry' | NotSentOutcome {
	switch (failure) {
		case 'RATE_LIMITED':
		case 'TRANSIENT':
			return 'retry';
		case 'UNKNOWN':
			return 'unknown';
		case 'UNSUPPORTED':
			return 'unsupported';
		case 'SIGN_IN_REQUIRED':
			return 'link_broken';
		case 'REFUSED':
		case 'NOT_FOUND':
		case 'CREDENTIALS_REJECTED':
		case 'QUOTA_REACHED':
			return 'failed';
	}
}

// Tells whether the message may go now. A short wait is spent at once, and checked again since a
// timer may end a little early. A longer one would hold back every other chat: the message falls
// due again once it is over instead, which counts as no attempt. Its due time is set on the
// database's clock, which the woken pass compares it with: the bridge's may be ahead.
async function waitOrDefer(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	pass: SendPass,
	computeWaitMs: () => number,
	ids: LogIds
): Promise<boolean> {
	for (let waitMs = computeWaitMs(); waitMs > 0; waitMs = computeWaitMs()) {
		const delayMs = Math.ceil(waitMs);
		if (delayMs > LONGEST_PACE_SLEEP_MS) {
			await deps.database.db
				.update(sendQueue)
				.set({ nextAttemptAt: sql`now() + make_interval(secs => ${delayMs / 1_000})` })
				.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, 'pending')));
			pass.wakeAfter(delayMs);
			deps.logger.debug({ ...ids, delayMs }, 'send paced');
			return false;
		}
		await sleep(delayMs);
	}
	return true;
}

// Every send the adapter answers counts toward the pace, whatever the answer: the bridge does not
// know whether Graph counts a refused call against its limits, and pacing one it did not costs only
// a delay. An UNSUPPORTED answer, which makes no call, costs the same delay.
async function sendAndRecord(
	deps: SendQueueWorkerDeps,
	pacer: SendPacer,
	paced: PacedSend,
	access: LinkAccess,
	content: Exclude<SentContent, SentReaction | SentChange>
): Promise<AdapterResult<SentMessage>> {
	const chatId = paced.teamsChatId;
	try {
		switch (content.kind) {
			case 'image':
				return await deps.adapter.sendImage(access, chatId, content.image, content.caption);
			case 'file':
				return await deps.adapter.sendFileUrl(access, chatId, content.file, content.caption);
			case 'reply':
				return await deps.adapter.sendReply(access, chatId, content.quotedMessageId, content.text);
			case 'text':
				return await deps.adapter.sendMessage(access, chatId, content.text);
		}
	} finally {
		pacer.recordSend(paced);
	}
}

// A reaction is paced as a message.
async function changeReaction(
	deps: SendQueueWorkerDeps,
	pacer: SendPacer,
	paced: PacedSend,
	access: LinkAccess,
	reaction: SentReaction
): Promise<AdapterResult<null>> {
	const { messageId, reactionType } = reaction;
	try {
		return reaction.kind === 'reaction'
			? await deps.adapter.setReaction(access, paced.teamsChatId, messageId, reactionType)
			: await deps.adapter.unsetReaction(access, paced.teamsChatId, messageId, reactionType);
	} finally {
		pacer.recordSend(paced);
	}
}

// An edit or a deletion is paced as a message, and goes through the adapter's own call, which reads
// the message first (port.ts). One that Teams throttled or that did not reach it goes again: an edit
// leaves the message with the same text, and a deletion of a message deleted is done.
async function callChange(
	deps: SendQueueWorkerDeps,
	pacer: SendPacer,
	paced: PacedSend,
	access: LinkAccess,
	change: SentChange
): Promise<AdapterResult<null>> {
	try {
		return change.kind === 'edit'
			? await deps.adapter.editMessage(access, paced.teamsChatId, change.messageId, change.text)
			: await deps.adapter.deleteMessage(access, paced.teamsChatId, change.messageId);
	} finally {
		pacer.recordSend(paced);
	}
}

// A send Teams throttled, or that may pass later, waits for its next attempt; another ends with the
// notice of its outcome. An edit of a message that Teams no longer holds, deleted there, has nothing
// to change and ends with no word: what its author did is lost nowhere, the portal room takes the
// message away with the notification of its deletion.
async function endFailedSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	content: SentContent,
	failed: { readonly failure: AdapterFailure; readonly retryAfterMs?: number },
	ids: LogIds
): Promise<void> {
	const reason = `send ${failed.failure}`;
	const call = makeFailedCall(SEND_OPERATIONS[content.kind], failed);
	countRateLimited(deps.metrics, call);
	if (isChangeContent(content) && failed.failure === 'NOT_FOUND') {
		await finishNotSent(deps, entry, 'sending', {
			outcome: 'unsupported',
			reason: 'message gone from Teams',
			ids,
			notifies: false
		});
		return;
	}
	const outcome = computeSendFailureOutcome(failed.failure);
	if (outcome === 'retry') {
		await postpone(deps, entry, 'sending', { reason, call }, ids);
		return;
	}
	await finishNotSent(deps, entry, 'sending', { outcome, reason, ids, notifies: true });
}

function isReactionContent(content: SentContent): content is SentReaction {
	return content.kind === 'reaction' || content.kind === 'reaction_removal';
}

function isChangeContent(content: SentContent): content is SentChange {
	return content.kind === 'edit' || content.kind === 'deletion';
}

function isChangeEntry(entry: SendEntry): entry is SendEntry & ChangeEntry {
	return entry.kind === 'edit' || entry.kind === 'deletion';
}

// The entry as the change reads it.
function changeEntry(entry: SendEntry): ChangeEntry {
	if (!isChangeEntry(entry)) throw new Error('A queue entry that carries no change');
	return entry;
}

// The message goes through a link of its sender that reaches the chat. A search that may pass later
// postpones the message; when no link reached the chat, the sender learns that a relink may help, if
// a link was broken.
async function prepareSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	accesses: AccessCache,
	ids: LogIds
): Promise<Preparation> {
	const found = await findLinkInChat(deps, entry.sender, entry.teamsChatId, accesses, ids);
	if (found.kind === 'postponed') return makePostponed(found.cause, found.ids);
	if (found.kind === 'link_broken') return makeNotSent('link_broken', 'link broken', ids);
	if (found.kind === 'absent') {
		return makeNotSent('failed', 'no link of the sender in the chat', ids);
	}
	const { chatType, members } = found.chat;
	const sender = { linkId: found.linkId, access: found.access };
	// The bridge bot created a group's portal room and reads its events: the chat's other members
	// may be linked internal users, or Teams users whose ghost is not in the room yet (#14).
	if (chatType === 'group') {
		return fetchMessageToSend(deps, entry, sender, null, accesses, found.ids);
	}
	// A 1:1's ghost made the room and reads it, unless it handed the room over to leave it for the
	// user who linked (#17): the bridge bot, which holds the room's power since, is in it and reads.
	if ((await fetchPortalRoom(deps.database, entry.teamsChatId))?.isHandedToBot === true) {
		return fetchMessageToSend(deps, entry, sender, null, accesses, found.ids);
	}
	const other = members.find((member) => !isSameTeamsUser(member, found.access));
	if (other === undefined) return makeNotSent('failed', 'no other member in the chat', found.ids);
	const ghostUserId = deps.ghosts.makeGhostUserId(other.teamsUserId);
	await ensureBotInRoom(deps, ghostUserId, entry.roomId, found.ids);
	return fetchMessageToSend(deps, entry, sender, ghostUserId, accesses, found.ids);
}

// The bridge bot answers the message in its room if it does not go: a portal room opened before
// the bot joined each one gets it now. A failure holds the message back no more than in a room the
// bridge opens.
async function ensureBotInRoom(
	deps: SendQueueWorkerDeps,
	ghostUserId: string,
	roomId: string,
	ids: LogIds
): Promise<void> {
	const botJoined = await deps.botRooms.ensureBotIn(ghostUserId, roomId);
	if (!botJoined.ok) {
		deps.logger.warn(makeFailureIds(botJoined.failure, ids), 'bridge bot not in portal room');
	}
}

// No message body is stored: the message is read again from the homeserver, as the ghost of a 1:1's
// other member, or as the bridge bot in a group's portal room, or a 1:1's whose ghost left for the
// user who linked (#17), null here, both of whom are in it. The edit of a message and its deletion
// read their own event the same way, then the one they concern (changes.ts).
async function fetchMessageToSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	link: Pick<ReadySend, 'linkId' | 'access'>,
	ghostUserId: string | null,
	accesses: AccessCache,
	ids: LogIds
): Promise<Preparation> {
	const eventReader = makeGhostReader(ghostUserId);
	const read = await deps.gateway.fetchEvent(eventReader, entry.roomId, entry.eventId);
	if (!read.ok) return makeEventReadFailure(read.failure, ids);
	const { postedAt } = read.value;
	const source: SendSource = { ...link, postedAt };
	if (isChangeEntry(entry)) {
		const prepared = await prepareChange(
			deps,
			entry,
			link.linkId,
			eventReader,
			read.value,
			accesses,
			ids
		);
		if (prepared.kind !== 'ready') return prepared;
		const { access, change } = prepared;
		return { kind: 'ready', ...source, access, content: change, ids: prepared.ids };
	}
	if (entry.kind !== 'message') {
		return fetchReactionToSend(deps, entry, source, findOutgoingChange(read.value), ids);
	}
	const message = findOutgoingMessage(read.value);
	const reader = { ...entry, ghostUserId };
	if (message?.kind === 'image') return fetchImageToSend(deps, reader, source, message, ids);
	if (message?.kind === 'file') return fetchFileToSend(deps, reader, source, message, ids);
	const text = message === null ? '' : computeTeamsText(message, deps.bridgeLanguage);
	// The message was redacted since it was queued, or it is a reply that only quotes: no notice.
	if (message === null || text === '') {
		return { kind: 'not_sent', outcome: 'failed', reason: 'no text left', ids, notifies: false };
	}
	// A reply quotes the Teams message the bridge carried as the event it answers, or from it; one
	// that answers another event, such as a notice of the bridge bot, goes as a message of its own.
	const { inReplyTo } = message;
	const quotedMessageId =
		inReplyTo === null
			? null
			: await fetchMappedTeamsMessageId(deps.database, entry.teamsChatId, inReplyTo);
	const content: SentContent =
		quotedMessageId === null ? { kind: 'text', text } : { kind: 'reply', quotedMessageId, text };
	return { kind: 'ready', ...source, content, ids };
}

// A reaction goes to the Teams message the bridge carried as the event it annotates, or from it, and
// the redaction of a reaction the bridge set takes it back. A reaction to another event gets a
// notice, in reply to that event, that it did not reach Teams. The redaction of anything else is a
// deletion of a message, which has an entry of its own (changes.ts). A reaction redacted since it
// was queued reads as no change at all, and is not sent.
async function fetchReactionToSend(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	link: SendSource,
	change: OutgoingChange | null,
	ids: LogIds
): Promise<Preparation> {
	if (entry.kind === 'reaction') {
		// A redacted reaction keeps no relation: taken back before its turn, it goes nowhere.
		if (change?.kind !== 'reaction') return makeQuietEnd('reaction taken back since queued', ids);
		const reactionType = findEmoji(change.key);
		if (reactionType === null) return makeNotSent('unsupported', 'reaction key is no emoji', ids);
		const messageId = await fetchMappedTeamsMessageId(
			deps.database,
			entry.teamsChatId,
			change.relatesTo
		);
		if (messageId === null) {
			return makeNotSent('unsupported', 'reaction to an event not carried', ids);
		}
		const content: SentReaction = {
			kind: 'reaction',
			reactionEventId: entry.eventId,
			messageId,
			reactionType
		};
		return { kind: 'ready', ...link, content, ids };
	}
	if (change?.kind !== 'redaction') return makeQuietEnd('no redaction left', ids);
	const sent = await fetchSentReaction(deps.database, change.redacts);
	// The reaction never reached Teams: it was taken back before its turn, or did not cross.
	if (sent === null) return makeQuietEnd('reaction not set in Teams', ids);
	if (sent.linkId !== link.linkId) {
		return makeNotSent('unsupported', 'reaction set by another link', ids);
	}
	const content: SentReaction = {
		kind: 'reaction_removal',
		reactionEventId: sent.eventId,
		messageId: sent.teamsMessageId,
		reactionType: sent.reactionType
	};
	return { kind: 'ready', ...link, content, ids };
}

// The image is downloaded with the application service's token, for an event of a portal room
// only, since the homeserver checks no room membership for it. One past the 3 MB the bridge sends
// to Teams crosses at its file URL, as a file does, and is downloaded no further than its declared
// size or that limit.
async function fetchImageToSend(
	deps: SendQueueWorkerDeps,
	entry: EventReader,
	link: SendSource,
	image: MatrixImage,
	ids: LogIds
): Promise<Preparation> {
	if (image.size !== null && image.size > MAX_SENT_IMAGE_BYTES) {
		return fetchFileToSend(deps, entry, link, image, ids);
	}
	const downloaded = await deps.gateway.downloadMedia(image.contentUri, MAX_SENT_IMAGE_BYTES);
	if (!downloaded.ok) {
		const failureIds = makeFailureIds(downloaded.failure, ids);
		return downloaded.failure.kind === 'transient'
			? makePostponed({ reason: 'image download failed', call: null }, failureIds)
			: makeNotSent('failed', 'image download failed', failureIds);
	}
	// Its event gave no size, or one smaller than the image: the message gives none rather than a
	// wrong one.
	if (downloaded.value.kind === 'too_large') {
		return fetchFileToSend(deps, entry, link, { ...image, size: null }, ids);
	}
	const { bytes, contentType } = downloaded.value;
	const type = computeImageType(contentType, image.mimetype);
	if (type === null) return makeNotSent('failed', 'not an image', ids);
	const caption = computeCaption(image);
	const content: SentContent = { kind: 'image', image: { bytes, contentType: type }, caption };
	return { kind: 'ready', ...link, content, ids };
}

// A guest account attaches no file in Teams: a file, or an image past what the bridge sends,
// reaches the chat at its file URL, which serves it from the homeserver, read with the application
// service's token as an image is, for an event of a portal room only (ADR 0008).
async function fetchFileToSend(
	deps: SendQueueWorkerDeps,
	entry: EventReader,
	link: SendSource,
	file: MatrixMedia,
	ids: LogIds
): Promise<Preparation> {
	if (deps.fileUrls === null) return makeNotSentWithoutFileUrl(file, ids);
	const saved = await saveFileUrl(deps.database, deps.fileUrls, {
		eventId: entry.eventId,
		roomId: entry.roomId,
		contentUri: file.contentUri
	});
	// The redaction of the event deletes its URL when it reaches the transactions endpoint, which
	// found none if it came between the event's read and the URL's save: the event is read again,
	// and a URL saved for a redacted one deleted. A redaction this read does not show yet comes to
	// the endpoint once the URL is saved.
	const reread = await deps.gateway.fetchEvent(
		makeGhostReader(entry.ghostUserId),
		entry.roomId,
		entry.eventId
	);
	if (!reread.ok) return makeEventReadFailure(reread.failure, ids);
	if (findOutgoingMessage(reread.value) === null) {
		await deleteFileUrl(deps.database, saved.id);
		return makeQuietEnd('redacted meanwhile', { ...ids, fileUrlId: saved.id });
	}
	const served: ServedFile = {
		name: file.name,
		url: saved.url,
		details: describeFileDetails(file.size, saved.expiresAt, deps.bridgeLanguage)
	};
	const content: SentContent = { kind: 'file', file: served, caption: computeCaption(file) };
	return { kind: 'ready', ...link, content, ids: { ...ids, fileUrlId: saved.id } };
}

// With file URLs off, a file does not cross, and its author learns why; an image past what the
// bridge sends to Teams gets the notice of its size, as before file URLs.
function makeNotSentWithoutFileUrl(media: MatrixMedia, ids: LogIds): Preparation {
	if (media.kind !== 'image') {
		return makeNotSent('unsupported', 'file URLs off', ids, { kind: 'fileNotSent' });
	}
	const maxMegabytes = MAX_SENT_IMAGE_BYTES / 1_000_000;
	return makeNotSent('unsupported', 'image too large', ids, {
		kind: 'imageTooLarge',
		maxMegabytes
	});
}

// A reply's caption may open with the fallback that quotes its message, as a text does.
function computeCaption(media: MatrixMedia): string {
	return media.inReplyTo === null ? media.caption : stripReplyFallback(media.caption);
}

// The type the homeserver serves the content as, or, when it names none, the one the event gives;
// null when that is not an image.
function computeImageType(served: string, declared: string | null): string | null {
	const named = served === '' || served === 'application/octet-stream' ? declared : served;
	return named?.startsWith('image/') === true ? named : null;
}

// A reply's text crosses without the fallback that quotes its message. Teams has no emote: one
// reads as Matrix clients show it, after an asterisk. A poll crosses as a text.
function computeTeamsText(message: MessageText | MatrixPoll, language: Language): string {
	if (message.kind === 'poll') return describePoll(message, language);
	const text = message.inReplyTo === null ? message.text : stripReplyFallback(message.text);
	return message.kind === 'emote' ? `* ${text}` : text;
}

// Teams makes a new message of each send: an entry left sending is never sent again (#8). Only a
// pending entry turns sending, so that no other pass sends it.
async function markSending(deps: SendQueueWorkerDeps, entry: SendEntry): Promise<boolean> {
	const marked = await deps.database.db
		.update(sendQueue)
		.set({ state: 'sending', attempts: entry.attempts + 1 })
		.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, 'pending')))
		.returning({ eventId: sendQueue.eventId });
	return marked.length > 0;
}

async function finishSent(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	teamsMessageId: string,
	{ postedAt, ids }: Pick<ReadySend, 'postedAt' | 'ids'>
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		await saveMessageMapping(tx, {
			teamsChatId: entry.teamsChatId,
			teamsMessageId,
			eventId: entry.eventId,
			direction: TO_TEAMS
		});
		await tx.update(sendQueue).set({ state: 'sent' }).where(eq(sendQueue.eventId, entry.eventId));
	});
	deps.metrics.messages.inc({ direction: TO_TEAMS, outcome: 'sent' });
	observeCrossing(deps.metrics, TO_TEAMS, postedAt);
	deps.logger.info({ ...ids, messageId: teamsMessageId, outcome: 'sent' }, 'message sent');
}

// A reaction set in Teams is recorded by its event, for its redaction to take it back; one taken back
// leaves the record, in the transaction that ends the entry.
async function finishReaction(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	linkId: string,
	reaction: SentReaction,
	ids: LogIds
): Promise<void> {
	await deps.database.db.transaction(async (tx) => {
		if (reaction.kind === 'reaction') {
			await saveSentReaction(tx, {
				eventId: reaction.reactionEventId,
				relatesTo: entry.annotatedEventId ?? entry.eventId,
				teamsChatId: entry.teamsChatId,
				teamsMessageId: reaction.messageId,
				linkId,
				reactionType: reaction.reactionType
			});
		} else {
			await deleteSentReaction(tx, reaction.reactionEventId);
		}
		await tx.update(sendQueue).set({ state: 'sent' }).where(eq(sendQueue.eventId, entry.eventId));
	});
	const message = reaction.kind === 'reaction' ? 'reaction sent' : 'reaction taken back';
	deps.logger.info({ ...ids, messageId: reaction.messageId, outcome: 'sent' }, message);
}

// The entry ends, failed or unknown, from the state the pass left it in, with the notice that
// answers it, in one transaction. An entry in another state was not this pass's to end.
async function finishNotSent(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	from: HeldState,
	notSent: NotSent
): Promise<void> {
	const { outcome, reason, ids, notifies } = notSent;
	const { state, level } = ENDINGS[outcome];
	// The notice of a reaction, an edit or a deletion answers the event it concerns, whatever stopped it.
	const notice =
		notSent.notice ??
		(entry.kind === 'message'
			? await makeMessageNotice(deps, entry, outcome)
			: ENTRY_NOTICES[entry.kind]);
	const ended = await deps.database.db.transaction(async (tx) => {
		const updated = await tx
			.update(sendQueue)
			.set({ state })
			.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, from)))
			.returning({ eventId: sendQueue.eventId });
		if (updated.length === 0) return false;
		if (notifies) {
			const action: HomeserverAction = {
				kind: 'notice',
				roomId: entry.roomId,
				notice,
				audience: { kind: 'person', matrixUserId: entry.sender },
				inReplyTo: entry.annotatedEventId ?? entry.eventId
			};
			await enqueueHomeserverAction(tx, action);
		}
		return true;
	});
	if (!ended) {
		deps.logger.error({ ...ids, reason }, 'send outcome unknown');
		return;
	}
	if (notifies) deps.onNoticeQueued();
	if (entry.kind !== 'message') {
		// An entry ending without a word, such as a reaction taken back before its turn, is no failure.
		const message = isChangeEntry(entry) ? 'change not sent' : 'reaction not sent';
		deps.logger[notifies ? level : 'info']({ ...ids, outcome, reason }, message);
		return;
	}
	deps.metrics.messages.inc({ direction: TO_TEAMS, outcome });
	deps.logger[level]({ ...ids, outcome, reason }, 'message not sent');
}

// A person whose licensed account's link is broken may write to the same Teams user at once, in the
// room of their guest account's chat.
async function makeMessageNotice(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	outcome: NotSentOutcome
): Promise<Notice> {
	return outcome === 'link_broken'
		? { kind: 'sendLinkBroken', guestRoomUrl: await fetchGuestRoomUrl(deps, entry.teamsChatId) }
		: ENDINGS[outcome].notice;
}

// A reaction that goes nowhere, and ends without a notice.
function makeQuietEnd(reason: string, ids: LogIds): Preparation {
	return { kind: 'not_sent', outcome: 'unsupported', reason, ids, notifies: false };
}

// The message waits for its next attempt within the retry bounds, counted from when it was
// queued, past which it ends failed. Only a pending entry waits, or a sending one whose send took
// no effect: one sending otherwise stays as it is, whether Teams got it being unknown, and is
// never sent again (#8, #9).
async function postpone(
	deps: SendQueueWorkerDeps,
	entry: SendEntry,
	from: HeldState,
	cause: TemporaryFailure,
	ids: LogIds
): Promise<void> {
	const { reason, call } = cause;
	const { attempts, delayMs } = computeNextAttempt(
		deps.retries,
		entry.attempts,
		entry.queuedAt,
		cause
	);
	if (delayMs === null) {
		const notSent = {
			outcome: 'failed',
			reason,
			ids: { ...ids, attempts },
			notifies: true
		} as const;
		await finishNotSent(deps, entry, from, notSent);
		return;
	}
	const postponed = await deps.database.db
		.update(sendQueue)
		.set({ state: 'pending', attempts, nextAttemptAt: new Date(Date.now() + delayMs) })
		.where(and(eq(sendQueue.eventId, entry.eventId), eq(sendQueue.state, from)))
		.returning({ eventId: sendQueue.eventId });
	if (postponed.length === 0) {
		deps.logger.error({ ...ids, reason }, 'send outcome unknown');
		return;
	}
	countRetry(deps.metrics, call);
	deps.logger.warn({ ...ids, reason, attempts, delayMs }, 'send postponed');
}

// The notice, when given, says more than the outcome's.
function makeNotSent(
	outcome: NotSentOutcome,
	reason: string,
	ids: LogIds,
	notice?: Notice
): Preparation {
	const notSent = { kind: 'not_sent', outcome, reason, ids, notifies: true } as const;
	return notice === undefined ? notSent : { ...notSent, notice };
}

function makePostponed(cause: TemporaryFailure, ids: LogIds): Preparation {
	return { kind: 'postponed', cause, ids };
}

function makeEventReadFailure(failure: HomeserverFailure, ids: LogIds): Preparation {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? makePostponed({ reason: 'event read failed', call: null }, failureIds)
		: makeNotSent('failed', 'event read failed', failureIds);
}
