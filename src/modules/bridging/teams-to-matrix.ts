import { fitEventText, isCutText } from '../../homeserver/event-text.js';
import { findShownText, isRedactedMessage } from '../../homeserver/events.js';
import {
	makeFailureIds,
	type HomeserverFailure,
	type ImageMessage,
	type Poster
} from '../../homeserver/gateway.js';
import type { DatabaseTransaction } from '../../infra/db.js';
import type { LogIds } from '../../infra/errors.js';
import { renderNotice, type ContentNotice, type Notice } from '../../notices.js';
import {
	isSameTeamsUser,
	type ChatMember,
	type ChatMembers,
	type ImageContent,
	type LinkAccess,
	type MessageImage,
	type TeamsMessage,
	type TeamsUser
} from '../../product/port.js';
import { endFileUrlOfEvent } from '../file-urls/urls.js';
import {
	fetchCachedAccess,
	isEditAccessGiven,
	type AccessCache,
	type LinkAccessDeps
} from '../link/access.js';
import { fetchMembersAndSavePeopleSeen } from '../people-seen/people.js';
import { isPastRetention } from '../retention/age.js';
import { makeTeamsCorrelationId } from './correlation.js';
import {
	openDailyCopies,
	saveCopiedBytes,
	type CopiedBytes,
	type DailyCopies
} from './daily-copies.js';
import { showGhostPhotos, showPortalRoomPhoto, type PhotoSource } from './ghost-photos.js';
import { fetchMemberLinks, makeIsLinked, splitGroupMembers, type LinkRow } from './member-links.js';
import {
	computeDigest,
	fetchFirstMappedEventId,
	fetchHandledImageKeys,
	fetchMappedEvents,
	fetchSentReactions,
	findMappedDirection,
	makeFileKey,
	makeImageKey,
	replaceRedactedMapping,
	saveHandledImages,
	saveMessageEdit,
	saveMessageMapping,
	saveMessageRedaction,
	type HandledImage,
	type MappedEvents,
	type MappedMessage,
	type RecordedReactionRead
} from './message-map.js';
import {
	computeGroupRoomName,
	ensureGroupPortalRoom,
	ensureOpenPortalRoom,
	ensurePortalRoom,
	fetchPortalRoom,
	followGroupMembers,
	HISTORY_PERIOD_MS,
	isHistoryDue,
	isPortalRoomOpened,
	saveHistoryImported,
	type ClosedPortalRoom,
	type EncryptedPortalRoom,
	type EnsuredPortalRoom,
	type FailedStep,
	type HistoryState,
	type PortalRoomDeps,
	type PortalRoomOpening
} from './portal-room.js';
import {
	makeEventReader,
	makePosterOfSender,
	makeRedactorOfRoom,
	makeRedactorOfSender
} from './posters.js';
import { makeReadBudget, type IsOutOfTime } from './read-budget.js';
import {
	NO_REACTION_CHANGES,
	countReactionsTakenBack,
	relayReactions,
	saveReactionChanges,
	type ReactionChanges,
	type ReactionHandling
} from './reactions.js';
import {
	countRateLimited,
	isBounded,
	isTemporary,
	makeFailedCall,
	makeUploadFailure,
	type FailedCall,
	type MayWait,
	type TemporaryFailure
} from './retry.js';
import {
	findImageExtension,
	isShownAsImage,
	MAX_FILES_READ,
	uploadFiles,
	type PendingFile
} from './teams-files.js';
import { computePlainText } from './text.js';

// How lately Teams created a message the bridge never relayed for an update of it to show it: the
// Teams client's updates of a message with a pasted image came within two seconds (dev platform
// run, 2026-12-07), and a message older than this is one the bridge did not bridge, before its
// link or its portal room.
const RECENT_UPDATE_MS = 10 * 60_000;

// The most images the bridge reads for one message. Microsoft documents no bound for the images a
// chat message holds (Microsoft Learn, "Limits and specifications for Microsoft Teams", read
// 2026-12-31) but the 100 KB of a post, which leaves room for hundreds of image tags: the bridge
// spaces the reads of one chat by 1.2 seconds, so that 20 take about 25 seconds. The others are told
// as not shown.
const MAX_IMAGES_READ = 20;

// The most files a notice names as not shown: the bound of those read, so that a message with more
// attachments than Teams lets one carry keeps its notice within what the homeserver takes. The others
// are told with the notice of the attachments the bridge shows nothing of.
const MAX_FILES_NAMED = MAX_FILES_READ;

export const NOTIFICATION_OUTCOMES = [
	'relayed',
	// The reactions the portal room shows of a message the bridge carried changed.
	'reactions',
	// Its writer deleted in Teams a message the bridge relayed, which the portal room shows no more.
	'deleted',
	// Its writer edited in Teams the text of a message the bridge relayed, which the portal room
	// shows anew.
	'edited',
	// Someone added members to a group chat or removed them in Teams, which its portal room followed.
	'members',
	// Someone changed a group chat's topic in Teams, or took it away, which its portal room took as
	// its name (#403).
	'renamed',
	'duplicate',
	'own_send',
	'system_event',
	'not_bridged',
	'unsupported',
	// The bridge keeps no id of a message this old, and cannot tell whether it relayed it (#552).
	'too_old',
	'not_found',
	'link_ended',
	'failed',
	// Teams refused the read of a group chat's message with the link's access, as it did to an account
	// removed from the chat, which a member who leaves it is taken to meet too, and the chat's portal
	// room is reviewed (#17).
	'refused',
	// A new link's read opened the portal room of a chat active in the last thirty days (#38).
	'opened',
	// The chat's portal room is one the bridge found encrypted, which it relays no more (#12).
	'encrypted'
] as const;

export type NotificationOutcome = (typeof NOTIFICATION_OUTCOMES)[number];

export interface TeamsToMatrixDeps extends LinkAccessDeps, PortalRoomDeps {
	// How long after the bridge set a reaction in Teams a read of the message may still not list it.
	readonly reactionListingMs: number;
	// How long the bridge keeps the ids of a message that crossed, or null for as long as its portal
	// room.
	readonly messageIdRetentionMs: number | null;
}

// The reactions the bridge set in Teams for a message, as its record held them before the message
// was read (reactions.ts).
type SentReactions = readonly RecordedReactionRead[];

const NO_SENT_REACTIONS: SentReactions = [];

// The message a notification named, and when the notification came.
export interface NotifiedMessage {
	readonly linkId: string;
	readonly changeType: string;
	readonly chatId: string;
	readonly messageId: string;
	readonly receivedAt: Date;
}

// What became of a notified message, of each image it handled, and of the reactions the portal room
// shows of it; a postponed one may pass on a later attempt.
export type Handling =
	| {
			readonly kind: 'handled';
			readonly outcome: NotificationOutcome;
			readonly relayed: FirstRelay | null;
			readonly images: readonly HandledImage[];
			// What it copied to the homeserver, which its chat's day counts, or null for nothing.
			readonly copied: CopiedBytes | null;
			readonly reactions: ReactionChanges;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds }
	// The link broke, as its access was refreshed or as Microsoft refused it to a read: the
	// notification waits for the relink, which reads its message, images included, with the new
	// access.
	| { readonly kind: 'waiting'; readonly ids: LogIds };

// A message the portal room shows from now on: what the message map holds of it, and when it was
// posted in Teams, or null for one that shows again, its deletion undone.
interface FirstRelay {
	readonly mapped: MappedMessage;
	readonly postedAt: Date | null;
}

type Handled = Extract<Handling, { readonly kind: 'handled' }>;
type Postponed = Extract<Handling, { readonly kind: 'postponed' }>;
type Waiting = Extract<Handling, { readonly kind: 'waiting' }>;

// An image of the message the bridge has not handled yet, with its place among the message's
// images and its key.
interface PendingImage {
	readonly index: number;
	readonly image: MessageImage;
	readonly key: string;
}

// An image of the message, read and uploaded.
interface UploadedImage extends PendingImage {
	readonly upload: ImageMessage;
}

interface UploadedImages {
	readonly kind: 'uploaded';
	readonly uploaded: readonly UploadedImage[];
	// The images that will not cross: Teams refused their read, or the homeserver their upload.
	readonly missed: readonly PendingImage[];
}

// What became of one image: uploaded, missed, or waiting with its message.
type ImageUpload =
	| { readonly kind: 'uploaded'; readonly image: ImageMessage }
	| { readonly kind: 'missed' }
	| Postponed
	| Waiting;

const MISSED: ImageUpload = { kind: 'missed' };

// The message to relay, read with the access of the link whose subscription notified it, whether
// the bridge relayed it already, the images and files it has not handled yet, the event its first
// event answers, for a reply, and whether its notification may wait for a read Teams did not serve
// yet.
interface RelayedMessage {
	readonly linkId: string;
	readonly accesses: AccessCache;
	readonly access: LinkAccess;
	readonly message: TeamsMessage;
	readonly isRelayed: boolean;
	// When the events the message is posted again in place of were redacted, or null for its first
	// relay.
	readonly redactedAt: Date | null;
	readonly images: readonly PendingImage[];
	readonly files: readonly PendingFile[];
	// How many of its attachments the bridge shows nothing of, as a card, which a notice tells:
	// none for a message relayed already.
	readonly unshownAttachments: number;
	readonly inReplyTo: string | null;
	readonly mayWait: MayWait;
	// Whether the time its notification may take is used, after which no image or file is read.
	readonly isOutOfTime: IsOutOfTime;
	// The time its events carry: Teams' for a message of the history a portal room opens with (#98),
	// null for the homeserver's.
	readonly sentAt: Date | null;
	// Where the history of the portal room the message opens, if it opens one, stands: pending for a
	// message of that history, until the rest of it is posted.
	readonly historyState: HistoryState;
	readonly ids: LogIds;
}

// The message whose images the poster uploads, and what its chat's day still takes.
interface ImageSource extends RelayedMessage {
	readonly poster: Poster;
	readonly copies: DailyCopies;
}

// A chat the bridging rule bridges, with the Teams user whose ghost its portal room opens with: the
// writer of a message to relay, or one of its Teams users without a link for a room a new link
// opens (#38) or a message a linked internal user wrote (#7); the chat's members, and the links of
// its internal users, the first of which a 1:1's portal room invites.
interface BridgedChat {
	readonly sender: ChatMember;
	readonly chat: ChatMembers;
	readonly unlinked: readonly ChatMember[];
	readonly recipients: readonly [LinkRow, ...LinkRow[]];
}

// A chat with a message to relay, and the link of the internal user who wrote it, who posts it under
// their own Matrix account (#7), or null when a Teams user without a link wrote it, whose ghost posts
// it.
interface RelayedChat extends BridgedChat {
	readonly author: LinkRow | null;
}

// A chat whose members all have a link, and whose portal room is open (#17): no Teams user without
// a link writes there or holds a ghost, so that the writer is a linked internal user, who posts under
// their own Matrix account (#7).
interface LinkedChat {
	readonly chat: ChatMembers;
	readonly recipients: readonly [LinkRow, ...LinkRow[]];
	readonly author: LinkRow;
}

// A message to relay, or why the bridge leaves it.
type Decision =
	| { readonly kind: 'skip'; readonly outcome: NotificationOutcome }
	| ({ readonly kind: 'relay' } & RelayedChat)
	| ({ readonly kind: 'relay_in_open_room' } & LinkedChat);

// A message to relay, as a Teams user without a link or a linked internal user wrote it.
type RelayedDecision = Exclude<Decision, { readonly kind: 'skip' }>;

// Relays a message a Teams user without a link wrote in a 1:1 or a group chat with linked internal
// users: the ghost of the Teams user creates a 1:1's portal room once, as a direct chat with the
// internal user, and the bridge bot a group's (portal-room.ts). The ghost carries the Teams user's
// name in the room, and posts the message's text as plain text, then each image
// pasted in it and each file attached to it, the first of them in reply to the event of a message
// it quotes. A message a linked internal user wrote in Teams goes the same way under their own
// Matrix account (#7), in a room the ghost of one of the chat's Teams users without a link opens, or
// in one that is open already, whoever else the chat holds (#17). The bridge reads only what the
// notification names, with the accesses of the link whose subscription sent it, or whose catch-up
// read it.
//
// Graph notified a message with a pasted image created, read then with no hosted image in it, then
// twice updated within two seconds (development platform run, 2026-12-07): the image came with an
// update, presumably once the Teams client had uploaded it. An update shows the images and files
// the message did not show yet; it shows a message the bridge never relayed only when Teams created
// it lately, as an image alone may come. A message its writer deleted disappears from the portal
// room, and the text of one its writer edited is replaced there.
//
// A deletion is read as Teams serves the message, whatever the notification's change type: Graph
// notified a deletion and its undoing deleted, then updated (run R16, 2026-12-13). The change type
// tells it alone for a message that Teams no longer serves, as one a retention rule erased (#574).
export async function bridgeNotifiedMessage(
	deps: TeamsToMatrixDeps,
	notified: NotifiedMessage,
	accesses: AccessCache,
	mayWait: MayWait,
	isOutOfTime: IsOutOfTime
): Promise<Handling> {
	const { linkId, messageId, changeType } = notified;
	const ids: LogIds = { linkId, messageId, changeType };
	const isChange = notified.changeType === 'updated' || notified.changeType === 'deleted';
	if (notified.changeType !== 'created' && !isChange) return makeHandled('unsupported', ids);
	const mapped = await findMappedDirection(deps.database, notified.chatId, notified.messageId);
	if (mapped === 'matrix_to_teams' && !isChange) return makeHandled('own_send', ids);
	if (mapped === 'teams_to_matrix' && !isChange) return makeHandled('duplicate', ids);
	// Nothing of a chat whose portal room the bridge found encrypted crosses (#12): neither a message
	// nor a change of one it carried, as an edit, a deletion or a reaction, nor a change of members or
	// of the chat's topic.
	const portalRoom = await fetchPortalRoom(deps.database, notified.chatId);
	if (portalRoom?.isEncrypted === true) {
		return makeHandled('encrypted', { ...ids, roomId: portalRoom.roomId });
	}
	const fresh = await fetchCachedAccess(deps, notified.linkId, accesses, ids);
	if (fresh.kind === 'ended') return makeHandled('link_ended', ids);
	if (fresh.kind === 'failed') {
		return handleTeamsFailure(makeFailedCall('refreshAccess', fresh), 'refresh', ids);
	}
	// The record of the reactions the bridge set in Teams is read before the message: each was set
	// before the read of the message, which therefore lists it, unless Teams lists late (reactions.ts).
	const sentReactions =
		mapped === null
			? NO_SENT_REACTIONS
			: await fetchSentReactions(deps.database, notified.chatId, notified.messageId);
	const read = await deps.adapter.readMessage(fresh.access, notified.chatId, notified.messageId);
	if (!read.ok) {
		const call = makeFailedCall('readMessage', read);
		countRateLimited(deps.metrics, call);
		// Graph notified the subscription of an account removed from a group chat of the removal, and
		// refused the account the read of that message with a 403 (docs/microsoft-events.md, Read a
		// message): the notification ends there, and the chat's portal room is reviewed, since the link
		// may have been the only one to read the chat. Any other refusal, as an answer the adapter does
		// not classify, which a change of Graph's format would make, stays a failure, and so does a
		// 1:1's chat, which nobody leaves.
		if (read.isForbidden === true && portalRoom?.chatType === 'group') {
			return makeHandled('refused', { ...ids, reason: 'read REFUSED' });
		}
		const erased =
			read.failure === 'NOT_FOUND' && notified.changeType === 'deleted'
				? await fetchMappedEvents(deps.database, notified.chatId, notified.messageId)
				: null;
		if (erased === null) return handleTeamsFailure(call, 'read', ids);
		const message = { chatId: notified.chatId, id: notified.messageId, sender: null };
		return redactDeletedMessage(deps, message, erased, sentReactions, ids);
	}
	const message = read.value;
	if (message.isSystemEvent) {
		if (message.isMemberChange) {
			return handleMemberChange(deps, notified.linkId, accesses, fresh.access, message.chatId, ids);
		}
		return message.isTopicChange
			? handleTopicChange(deps, notified.linkId, fresh.access, message.chatId, ids)
			: makeHandled('system_event', ids);
	}
	const mappedEvents =
		mapped === null ? null : await fetchMappedEvents(deps.database, message.chatId, message.id);
	if (message.deletedAt !== null) {
		return mappedEvents === null
			? makeHandled('unsupported', ids)
			: redactDeletedMessage(deps, message, mappedEvents, sentReactions, ids);
	}
	if (mapped === 'matrix_to_teams') {
		return followSentMessage(deps, message, mappedEvents, sentReactions, ids);
	}
	// A message whose writer undid its deletion is posted again, whole, as new events.
	const redactedAt = mappedEvents?.redactedAt ?? null;
	const isRelayed = mapped !== null && redactedAt === null;
	// A catch-up lists as created a message that a reaction or an edit changed since, whatever its age:
	// once the purge erased its ids, the portal room would show it a second time.
	if (mapped === null && isPastRetention(message.createdAt, deps.messageIdRetentionMs)) {
		return makeHandled('too_old', ids);
	}
	const createdBeforeMs = notified.receivedAt.getTime() - message.createdAt.getTime();
	if (isChange && mapped === null && createdBeforeMs > RECENT_UPDATE_MS) {
		return makeHandled('unsupported', ids);
	}
	const listed = await listChatMembers(deps, notified.linkId, fresh.access, notified.chatId, ids);
	if (!listed.ok) return listed.handling;
	const decision = await decide(deps, message, listed.chat, portalRoom !== null);
	if (decision.kind === 'skip') return makeHandled(decision.outcome, ids);
	// An edit of a message relayed already shows as a replacement of its text, before the images and
	// files the message did not show yet, which cross as with any update: whether Teams marks as an
	// edit the update that brings a pasted image is not known.
	const { editedAt } = message;
	const edit =
		isRelayed && mappedEvents !== null && editedAt !== null && isNewEdit(editedAt, mappedEvents)
			? await showEdit(deps, message, editedAt, mappedEvents, decision.author, ids)
			: null;
	if (edit !== null && (edit.kind !== 'handled' || edit.outcome === 'failed')) return edit;
	const handled =
		redactedAt === null
			? await fetchHandledImageKeys(deps.database, message.chatId, message.id)
			: new Set<string>();
	const images = findPendingImages(message, handled);
	const files = findPendingFiles(message, handled);
	// Of a message relayed already, only its new images and files cross.
	const text = isRelayed ? '' : computePlainText(message.body);
	// What the bridge shows nothing of, as a card, a notice tells at the message's first relay.
	const unshownAttachments = isRelayed ? 0 : message.unshownAttachments;
	if (hasNothingToShow(text, images, files, unshownAttachments)) {
		if (!isRelayed) return makeHandled('unsupported', ids);
		// The reactions of a message the room shows cross with no message to post, so that the room
		// follows its members before them as it does before a message: a user who linked since may react
		// before the room review of their link has run, when their account is not in the room yet (#17).
		if (message.reactions.length > 0) {
			const photoSource = {
				linkId: notified.linkId,
				tenantId: fresh.access.tenantId,
				accesses,
				ids
			};
			const opening = {
				historyState: 'imported',
				sentAt: null,
				editsCross: () => isEditAccessGiven(deps, notified.linkId, accesses, ids)
			} as const;
			const room = await ensureRoomToPostIn(deps, message.chatId, decision, opening, photoSource);
			if (!room.ok) return handleUnopenedRoom(room, ids);
		}
		return edit?.kind === 'handled' && edit.outcome === 'edited'
			? withReactions(deps, message, edit, true, sentReactions)
			: relayMappedReactions(deps, message, sentReactions, ids);
	}
	// A message that opens a portal room comes after the chat's recent messages (#98).
	if (!isRelayed) {
		const historySource = {
			linkId: notified.linkId,
			accesses,
			access: fresh.access,
			chat: listed.chat,
			chatId: message.chatId,
			listedBefore: message.createdAt,
			hasOpenRoom: portalRoom !== null,
			mayWait,
			isOutOfTime,
			ids
		};
		const held = await importHistory(deps, historySource);
		if (held !== null) return held;
	}
	// A reply answers the event of the first message it quotes that the bridge carried; a reply that
	// quotes none of them shows as a message of its own.
	const inReplyTo = isRelayed
		? null
		: await fetchFirstMappedEventId(deps.database, message.chatId, message.quotedMessageIds);
	const relayed: RelayedMessage = {
		linkId: notified.linkId,
		accesses,
		access: fresh.access,
		message,
		isRelayed,
		redactedAt,
		images,
		files,
		unshownAttachments,
		inReplyTo,
		mayWait,
		isOutOfTime,
		sentAt: null,
		historyState: 'imported',
		ids
	};
	return withReactions(
		deps,
		message,
		await relay(deps, relayed, text, decision),
		isRelayed,
		sentReactions
	);
}

// Whether a message brings nothing the portal room shows: no text, image or file to post, and no
// attachment to tell of.
function hasNothingToShow(
	text: string,
	images: readonly PendingImage[],
	files: readonly PendingFile[],
	unshownAttachments: number
): boolean {
	return text === '' && images.length === 0 && files.length === 0 && unshownAttachments === 0;
}

// The images of the message the bridge has not handled yet, by their keys, with their places. An
// image's key is the same through the edits of its message, whoever makes them, though each gives
// the image another id: an edited message does not show its images again (port.ts, MessageImage).
function findPendingImages(message: TeamsMessage, handled: ReadonlySet<string>): PendingImage[] {
	return message.images.flatMap((image, index) => {
		const key = makeImageKey(image.key);
		return handled.has(key) ? [] : [{ index, image, key }];
	});
}

// The files the message attaches that the bridge has not handled yet, as for its images.
function findPendingFiles(message: TeamsMessage, handled: ReadonlySet<string>): PendingFile[] {
	return message.files.flatMap((file, index) => {
		const key = makeFileKey(file.id);
		return handled.has(key) ? [] : [{ index, file, key }];
	});
}

// What a handled message leaves in the database, in the caller's transaction: its mapping to its
// first event, which takes the place of the events its deletion redacted, the images and files it
// handled, what they add to its chat's day, and the reactions the portal room shows of it.
export async function saveHandling(
	tx: DatabaseTransaction,
	{
		relayed,
		images,
		copied,
		reactions
	}: Pick<Handled, 'relayed' | 'images' | 'copied' | 'reactions'>
): Promise<void> {
	if (relayed !== null) {
		await replaceRedactedMapping(tx, relayed.mapped);
		await saveMessageMapping(tx, relayed.mapped);
	}
	await saveHandledImages(tx, images);
	if (copied !== null) await saveCopiedBytes(tx, copied);
	await saveReactionChanges(tx, reactions);
}

// The most messages the history a portal room opens with holds (#98): the one page the adapter
// reads (docs/decisions.md, 2026-12-13).
const HISTORY_MESSAGE_COUNT = 20;

// A message of the history has no image or file the bridge handled yet.
const NONE_HANDLED: ReadonlySet<string> = new Set();

// The chat whose portal room opens, and what its history is read and posted with.
interface HistorySource {
	readonly linkId: string;
	readonly accesses: AccessCache;
	readonly access: LinkAccess;
	readonly chat: ChatMembers;
	readonly chatId: string;
	// The history holds the messages created before this moment, and in the thirty days before it:
	// the creation of the message that opens the room, or the new link's read that asks for the room.
	readonly listedBefore: Date;
	// Whether the chat's room is open, as the message or the read that asks for the history found it
	// (#17): a room open stays bridged while a linked internal user is left in it, so that the history
	// it still waits for crosses, but for the messages of a Teams user without a link who left the
	// chat, which no ghost posts.
	readonly hasOpenRoom: boolean;
	readonly mayWait: MayWait;
	readonly isOutOfTime: IsOutOfTime;
	readonly ids: LogIds;
}

// Posts in a portal room, before the message that opens it, the chat's recent messages, each as a
// notified message crosses, by its writer's ghost, or under a linked internal user's own account
// (#7), and with its Teams time, oldest first: Synapse
// adds an event after the room's existing ones whatever its time, so the history goes once, when
// the room opens (docs/research/2026-12-07-beyond-plain-text.md, C.2). The room records when it
// went, and a room the chat command opened, where the internal user writes first, has none. A
// failure that may pass later holds the opening message back, and its next attempt goes on with
// the history, which the message map tells apart from what crossed already; the listing failing
// otherwise, or past the retry bounds, the room opens without its history. The history stops,
// what is left of it untold, once the internal user writes in the room or the chat command opens
// it, which a stop amid the history leaves open: the rest would show after their messages.
async function importHistory(
	deps: TeamsToMatrixDeps,
	source: HistorySource
): Promise<Postponed | Waiting | null> {
	const { chatId, ids } = source;
	if (!(await isHistoryDue(deps.database, chatId))) return null;
	const listed = await deps.adapter.listRecentMessages(
		source.access,
		chatId,
		source.listedBefore,
		HISTORY_MESSAGE_COUNT
	);
	if (!listed.ok) {
		const call = makeFailedCall('listRecentMessages', listed);
		countRateLimited(deps.metrics, call);
		if (call.failure === 'SIGN_IN_REQUIRED') return { kind: 'waiting', ids };
		const cause = { reason: `history ${call.failure}`, call };
		if (isTemporary(call.failure) && source.mayWait(cause)) return makePostponed(cause, ids);
		deps.logger.warn({ ...ids, failure: call.failure }, 'history not read');
		await saveHistoryImported(deps.database.db, chatId);
		return null;
	}
	const since = source.listedBefore.getTime() - HISTORY_PERIOD_MS;
	const messages = listed.value
		.filter(({ createdAt, isSystemEvent }) => !isSystemEvent && createdAt.getTime() > since)
		.reverse();
	let shown = 0;
	for (const message of messages) {
		if (!(await isHistoryDue(deps.database, chatId))) break;
		const handled = await importHistoryMessage(deps, source, message);
		if (handled.kind !== 'handled') return handled;
		deps.metrics.historyMessages.inc({ outcome: handled.outcome });
		if (handled.outcome === 'relayed') shown += 1;
	}
	await saveHistoryImported(deps.database.db, chatId);
	deps.logger.info(
		{ ...ids, historyListed: listed.value.length, historyShown: shown },
		'history imported'
	);
	return null;
}

// A chat a new link's read found active in the last thirty days (#38), and when the read stored it.
export interface RecentChat {
	readonly linkId: string;
	readonly chatId: string;
	readonly receivedAt: Date;
}

// Opens, under the chat's lock, which the caller holds, the portal room of a chat a new link's read
// found active in the thirty days before the link (#38), as a Teams message opens one: its opening
// notice, then the chat's recent messages from before the read, and the room even when none of them
// crosses, so that the internal user can write first in a chat they had. A chat whose room opened
// already, as one a notification opened first, gets no second one and no history: a 1:1's room has
// nothing left to do, and a group's invites the internal users who linked since, as a message would.
// A retry goes on with what a failure that may pass held back, the rest of the history or the
// notice, as the retry of a message that opens a room does. A chat the bridging rule leaves out
// gets no room, but one whose room is open already, which the rule does not read (#17): nothing is
// left to open there, and the room's members follow the room review of the new link and the messages.
export async function openRecentChat(
	deps: TeamsToMatrixDeps,
	recent: RecentChat,
	accesses: AccessCache,
	mayWait: MayWait,
	isOutOfTime: IsOutOfTime
): Promise<Handling> {
	const { linkId, chatId } = recent;
	const ids: LogIds = { linkId };
	const existing = await fetchPortalRoom(deps.database, chatId);
	if (existing?.chatType === 'oneOnOne' && (await isPortalRoomOpened(deps.database, chatId))) {
		return makeHandled('duplicate', ids);
	}
	const fresh = await fetchCachedAccess(deps, linkId, accesses, ids);
	if (fresh.kind === 'ended') return makeHandled('link_ended', ids);
	if (fresh.kind === 'failed') {
		return handleTeamsFailure(makeFailedCall('refreshAccess', fresh), 'refresh', ids);
	}
	const { access } = fresh;
	const listed = await listChatMembers(deps, linkId, access, chatId, ids);
	if (!listed.ok) return listed.handling;
	const { chat } = listed;
	const bridged = await findBridgedMembers(deps, chat);
	if (bridged === null) return makeHandled(existing === null ? 'not_bridged' : 'duplicate', ids);
	const source = {
		linkId,
		accesses,
		access,
		chat,
		chatId,
		listedBefore: recent.receivedAt,
		hasOpenRoom: existing !== null,
		mayWait,
		isOutOfTime,
		ids
	};
	const held = await importHistory(deps, source);
	if (held !== null) return held;
	// The room, opened by a message of the history or by none, as when none crosses, gets what it
	// lacks: its opening notice, by the ghost of one of its Teams users without a link, and a group's
	// members.
	const [sender] = bridged.unlinked;
	const room = await ensurePortalRoomWithPhotos(
		deps,
		chatId,
		{ sender, chat, ...bridged },
		{
			historyState: 'imported',
			sentAt: null,
			editsCross: () => isEditAccessGiven(deps, linkId, accesses, ids)
		},
		{ linkId, tenantId: access.tenantId, accesses, ids }
	);
	if (!room.ok) return handleUnopenedRoom(room, ids);
	return makeHandled(existing === null ? 'opened' : 'duplicate', { ...ids, roomId: room.roomId });
}

// The chat's members, as the link's access reads them, which records the people the link sees, or
// how the caller ends when Teams refuses them.
async function listChatMembers(
	deps: TeamsToMatrixDeps,
	linkId: string,
	access: LinkAccess,
	chatId: string,
	ids: LogIds
): Promise<
	| { readonly ok: true; readonly chat: ChatMembers }
	| { readonly ok: false; readonly handling: Handling }
> {
	const listed = await fetchMembersAndSavePeopleSeen(deps, linkId, access, chatId);
	if (listed.ok) return { ok: true, chat: listed.value };
	const call = makeFailedCall('listMembers', listed);
	countRateLimited(deps.metrics, call);
	return { ok: false, handling: handleTeamsFailure(call, 'members', ids) };
}

// A message of the history crosses as a notified one, but for one the bridge carried already,
// as before a stop amid the history, and its events carry its Teams time. What it leaves is saved
// at once, so that the next message of the history finds it, as a reply to it does.
async function importHistoryMessage(
	deps: TeamsToMatrixDeps,
	source: HistorySource,
	message: TeamsMessage
): Promise<Handling> {
	const ids: LogIds = { linkId: source.linkId, messageId: message.id };
	if ((await findMappedDirection(deps.database, message.chatId, message.id)) !== null) {
		return makeHandled('duplicate', ids);
	}
	const decision = await decide(deps, message, source.chat, source.hasOpenRoom);
	if (decision.kind === 'skip') return makeHandled(decision.outcome, ids);
	const text = computePlainText(message.body);
	const images = findPendingImages(message, NONE_HANDLED);
	const files = findPendingFiles(message, NONE_HANDLED);
	const { unshownAttachments } = message;
	if (hasNothingToShow(text, images, files, unshownAttachments)) {
		return makeHandled('unsupported', ids);
	}
	const relayed: RelayedMessage = {
		linkId: source.linkId,
		accesses: source.accesses,
		access: source.access,
		message,
		isRelayed: false,
		redactedAt: null,
		images,
		files,
		unshownAttachments,
		inReplyTo: await fetchFirstMappedEventId(
			deps.database,
			message.chatId,
			message.quotedMessageIds
		),
		mayWait: source.mayWait,
		isOutOfTime: source.isOutOfTime,
		sentAt: message.createdAt,
		historyState: 'pending',
		ids
	};
	const handling = await withReactions(
		deps,
		message,
		await relay(deps, relayed, text, decision),
		false,
		NO_SENT_REACTIONS
	);
	if (handling.kind !== 'handled') return handling;
	await deps.database.db.transaction((tx) => saveHandling(tx, handling));
	deps.logger.info({ ...handling.ids, outcome: handling.outcome }, 'history message handled');
	return handling;
}

// A system event that reports members added to a group chat or removed from it has the chat's
// portal room follow its members, read after it with the accesses of the link whose subscription
// notified it (#16), each ghost with its Teams user's photo (#168); a chat without a group's portal
// room has nothing to follow.
async function handleMemberChange(
	deps: TeamsToMatrixDeps,
	linkId: string,
	accesses: AccessCache,
	access: LinkAccess,
	chatId: string,
	ids: LogIds
): Promise<Handling> {
	const room = await fetchPortalRoom(deps.database, chatId);
	if (room?.chatType !== 'group') return makeHandled('system_event', ids);
	const listed = await listChatMembers(deps, linkId, access, chatId, ids);
	if (!listed.ok) return listed.handling;
	const group = await splitGroupMembers(deps.database, listed.chat.members);
	const roomIds = { ...ids, roomId: room.roomId };
	const followed = await followGroupMembers(deps, room.roomId, group, roomIds);
	if (!followed.ok) return handleHomeserverFailure(followed.failure, 'members', roomIds);
	const source = { linkId, tenantId: access.tenantId, accesses, ids };
	await showGhostPhotos(deps, source, room.roomId, group.unlinked);
	return makeHandled('members', { ...roomIds, ...followed.value });
}

// A system event that reports a group chat's topic changed has the chat's portal room take the
// name its topic gives now, or the name it would get at its creation once the topic is taken away,
// from the bridge bot (#403). The topic is the one the chat holds when the bridge reads it with the
// accesses of the link whose subscription notified the event, not the event's: the page says
// nothing of what the event holds once a topic is taken away, and a change that Teams reports twice,
// or a late notification of an earlier change, then reads as the chat is. The bot renames the room
// unless it shows that name already, which counts a duplicate, so that the room is renamed once. A
// chat with no group's portal room has nothing to rename: a room opened later takes the topic the
// chat has then. A chat with neither a topic nor a Teams user without a link has nothing to name
// its room after, and the room keeps its name.
async function handleTopicChange(
	deps: TeamsToMatrixDeps,
	linkId: string,
	access: LinkAccess,
	chatId: string,
	ids: LogIds
): Promise<Handling> {
	const room = await fetchPortalRoom(deps.database, chatId);
	if (room?.chatType !== 'group') return makeHandled('system_event', ids);
	const listed = await listChatMembers(deps, linkId, access, chatId, ids);
	if (!listed.ok) return listed.handling;
	const { topic, members } = listed.chat;
	const { unlinked } = await splitGroupMembers(deps.database, members);
	const name = computeGroupRoomName({ topic, unlinked });
	const roomIds = { ...ids, roomId: room.roomId };
	if (name === '') return makeHandled('system_event', roomIds);
	const named = await deps.gateway.ensurePortalRoomName(room.roomId, name);
	if (!named.ok) return handleHomeserverFailure(named.failure, 'rename', roomIds);
	return makeHandled(named.value ? 'renamed' : 'duplicate', roomIds);
}

// A chat is bridged when it has at least one linked internal user and at least one member without
// a link, a 1:1 or a group (#14); that rule decides when a chat starts being bridged, and a chat
// whose portal room is open stays bridged while a linked internal user is left in it, whoever
// else is (#17). A message a Teams user without a link wrote crosses under their ghost, and one a
// linked internal user wrote in Teams under their own Matrix account (#7).
async function decide(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	chat: ChatMembers,
	hasOpenRoom: boolean
): Promise<Decision> {
	const linked = await fetchMemberLinks(deps.database, chat.members);
	const bridged = computeBridgedMembers(chat, linked);
	const writer = message.sender;
	if (bridged === null) {
		const [first, ...others] = linked;
		if (!hasOpenRoom || first === undefined) return { kind: 'skip', outcome: 'not_bridged' };
		const author =
			writer === null ? undefined : linked.find((link) => isSameTeamsUser(link, writer));
		if (author === undefined) return { kind: 'skip', outcome: 'unsupported' };
		return { kind: 'relay_in_open_room', chat, recipients: [first, ...others], author };
	}
	if (writer === null) return { kind: 'skip', outcome: 'unsupported' };
	const member = bridged.unlinked.find((candidate) => isSameTeamsUser(candidate, writer));
	if (member !== undefined)
		return { kind: 'relay', sender: member, author: null, chat, ...bridged };
	const author = bridged.recipients.find((link) => isSameTeamsUser(link, writer));
	if (author === undefined) return { kind: 'skip', outcome: 'unsupported' };
	return { kind: 'relay', sender: bridged.unlinked[0], author, chat, ...bridged };
}

// The members of a chat the bridging rule bridges, one linked internal user at least and one Teams
// user without a link: the links of its internal users, the first of which a 1:1's portal room
// invites, and its Teams users without a link; null for a chat the rule leaves out.
async function findBridgedMembers(
	deps: TeamsToMatrixDeps,
	chat: ChatMembers
): Promise<BridgedMembers | null> {
	return computeBridgedMembers(chat, await fetchMemberLinks(deps.database, chat.members));
}

// The bridging rule, from the chat's members and the links among them: null for a chat that has
// no linked internal user or no member without a link.
function computeBridgedMembers(
	chat: ChatMembers,
	linked: readonly LinkRow[]
): BridgedMembers | null {
	const isLinked = makeIsLinked(linked);
	const [firstUnlinked, ...otherUnlinked] = chat.members.filter((member) => !isLinked(member));
	const [first, ...others] = linked;
	if (first === undefined || firstUnlinked === undefined) return null;
	return { unlinked: [firstUnlinked, ...otherUnlinked], recipients: [first, ...others] };
}

interface BridgedMembers {
	readonly unlinked: readonly [ChatMember, ...ChatMember[]];
	readonly recipients: readonly [LinkRow, ...LinkRow[]];
}

// The portal room of a chat the bridging rule bridges, ready for the sender's ghost to post in: a
// group's, which the bridge bot creates, or a 1:1's, which the ghost creates, each ghost showing
// its Teams user's photo, and a 1:1's room the photo of its one Teams user (#168).
async function ensurePortalRoomWithPhotos(
	deps: TeamsToMatrixDeps,
	chatId: string,
	{ sender, chat, unlinked, recipients }: BridgedChat,
	opening: PortalRoomOpening,
	photoSource: PhotoSource
): Promise<EnsuredPortalRoom> {
	const { ids } = photoSource;
	const room =
		chat.chatType === 'group'
			? await ensureGroupPortalRoom(
					deps,
					{
						chatId,
						topic: chat.topic,
						unlinked,
						linkedUserIds: recipients.map(({ matrixUserId }) => matrixUserId)
					},
					sender,
					opening,
					ids
				)
			: await ensurePortalRoom(deps, chatId, sender, recipients[0], opening, ids);
	if (!room.ok) return room;
	if (chat.chatType === 'group') {
		await showGhostPhotos(deps, photoSource, room.roomId, unlinked);
	} else {
		await showGhostPhotos(deps, photoSource, room.roomId, [sender]);
		await showPortalRoomPhoto(deps, { ...ids, roomId: room.roomId }, room.ghost.userId);
	}
	return room;
}

// The portal room a message is posted in, and who posts there: the ghost of the Teams user without
// a link who wrote it, or the linked internal user who wrote it, under their own Matrix account
// (#7), in a room the bridging rule opens or makes ready; or, in a chat whose members all have a link
// and whose room is open already, the linked internal user, with no ghost made or brought in (#17).
async function ensureRoomToPostIn(
	deps: TeamsToMatrixDeps,
	chatId: string,
	decision: RelayedDecision,
	opening: PortalRoomOpening,
	photoSource: PhotoSource
): Promise<
	| { readonly ok: true; readonly roomId: string; readonly poster: Poster }
	| FailedStep
	| EncryptedPortalRoom
	| ClosedPortalRoom
> {
	if (decision.kind === 'relay_in_open_room') {
		const open = await ensureOpenPortalRoom(
			deps,
			{
				chatId,
				chatType: decision.chat.chatType,
				linkedUserIds: decision.recipients.map(({ matrixUserId }) => matrixUserId)
			},
			opening,
			photoSource.ids
		);
		return open.ok
			? {
					ok: true,
					roomId: open.roomId,
					poster: { kind: 'internalUser', userId: decision.author.matrixUserId }
				}
			: open;
	}
	const room = await ensurePortalRoomWithPhotos(deps, chatId, decision, opening, photoSource);
	if (!room.ok) return room;
	const poster: Poster =
		decision.author === null
			? { kind: 'ghost', userId: room.ghost.userId }
			: { kind: 'internalUser', userId: decision.author.matrixUserId };
	return { ok: true, roomId: room.roomId, poster };
}

// The images and files are read and uploaded before anything is posted, so that a read Teams
// throttles holds the message back whole while its notification may wait. An image or a file that
// will not cross leaves the rest of the message to cross, followed by a notice of the bridge bot in
// reply to its first event, one for the images and one that names the files, and so does an
// attachment the bridge shows nothing of, as a card, with a third notice (#11). A text longer than an
// event may be shows its beginning, with a notice that sends to Teams for its end. That event stands
// for the message in the message map, or the first notice when nothing else crossed, so that a
// notification Graph repeats posts nothing twice.
async function relay(
	deps: TeamsToMatrixDeps,
	relayed: RelayedMessage,
	text: string,
	decision: RelayedDecision
): Promise<Handling> {
	const { message, ids } = relayed;
	const opening = {
		historyState: relayed.historyState,
		sentAt: relayed.sentAt,
		editsCross: () => isEditAccessGiven(deps, relayed.linkId, relayed.accesses, ids)
	};
	const photoSource = { ...relayed, tenantId: relayed.access.tenantId };
	const room = await ensureRoomToPostIn(deps, message.chatId, decision, opening, photoSource);
	if (!room.ok) return handleUnopenedRoom(room, ids);
	const { poster } = room;
	const roomIds = { ...ids, roomId: room.roomId };
	const copies = await openDailyCopies(deps.database, message.chatId);
	const images = await uploadImages(deps, { ...relayed, poster, copies, ids: roomIds });
	if (images.kind !== 'uploaded') return images;
	const files = await uploadFiles(deps, {
		...relayed,
		poster,
		copies,
		writer: message.sender,
		recipients: decision.recipients,
		ids: roomIds
	});
	if (files.kind !== 'uploaded') return files;
	// The same Teams message always gets the same transaction ids, from its correlation id: a send
	// the bridge repeats after a stop then gets the event the homeserver already made
	// (architecture.md). A message posted again adds when its last events were redacted, which would
	// otherwise be the events it gets back.
	const correlationId = makeTeamsCorrelationId(message.chatId, message.id);
	const transactionId =
		relayed.redactedAt === null
			? correlationId
			: `${correlationId}.again.${String(relayed.redactedAt.getTime())}`;
	const shownIds: string[] = [];
	// Only the message's first event answers the quoted one.
	let { inReplyTo } = relayed;
	const { sentAt } = relayed;
	const shownText = fitEventText(text);
	if (text !== '') {
		const sent = await deps.gateway.sendText(
			poster,
			room.roomId,
			shownText.text,
			transactionId,
			inReplyTo,
			sentAt
		);
		if (!sent.ok) return handleHomeserverFailure(sent.failure, 'send', roomIds);
		shownIds.push(sent.value);
		inReplyTo = null;
	}
	const missed: PendingImage[] = [...images.missed];
	const shownImages: HandledImage[] = [];
	for (const uploaded of images.uploaded) {
		// An image's transaction id holds its key, which a later version of the message keeps.
		const imageTransactionId = `${transactionId}.image.${uploaded.key}`;
		const sent = await deps.gateway.sendImage(
			poster,
			room.roomId,
			uploaded.upload,
			imageTransactionId,
			inReplyTo,
			sentAt
		);
		if (sent.ok) {
			shownIds.push(sent.value);
			inReplyTo = null;
			shownImages.push(makeHandledImage(message, uploaded.key, sent.value));
		} else if (sent.failure.kind === 'transient') {
			return handleHomeserverFailure(sent.failure, 'send image', roomIds);
		} else {
			missed.push(uploaded);
			deps.logger.warn(
				{ ...makeFailureIds(sent.failure, roomIds), image: uploaded.index },
				'image not sent'
			);
		}
	}
	const missedFiles: PendingFile[] = [...files.missed];
	const shownFiles: HandledImage[] = [];
	for (const uploaded of files.uploaded) {
		const fileTransactionId = `${transactionId}.file.${uploaded.key}`;
		const sent = isShownAsImage(uploaded.upload)
			? await deps.gateway.sendImage(
					poster,
					room.roomId,
					{ ...uploaded.upload, width: null, height: null },
					fileTransactionId,
					inReplyTo,
					sentAt
				)
			: await deps.gateway.sendFile(
					poster,
					room.roomId,
					uploaded.upload,
					fileTransactionId,
					inReplyTo,
					sentAt
				);
		if (sent.ok) {
			shownIds.push(sent.value);
			inReplyTo = null;
			shownFiles.push(makeHandledImage(message, uploaded.key, sent.value));
		} else if (sent.failure.kind === 'transient') {
			return handleHomeserverFailure(sent.failure, 'send file', roomIds);
		} else {
			missedFiles.push(uploaded);
			deps.logger.warn(
				{ ...makeFailureIds(sent.failure, roomIds), file: uploaded.index },
				'file not sent'
			);
		}
	}
	const [shown = null] = shownIds;
	// A notice's transaction id holds the key of the first image or file it names, or tells it is the
	// attachments' one.
	const notices: { readonly key: string; readonly notice: Notice | ContentNotice }[] = [];
	if (shownText.isCut) notices.push({ key: 'text', notice: { kind: 'textCut' } });
	const [firstMissed] = missed;
	if (firstMissed !== undefined) {
		notices.push({
			key: firstMissed.key,
			notice: { kind: 'imagesNotShown', count: missed.length }
		});
	}
	const [firstMissedFile] = missedFiles;
	if (firstMissedFile !== undefined) {
		notices.push({
			key: firstMissedFile.key,
			notice: {
				kind: 'filesNotShown',
				names: missedFiles.slice(0, MAX_FILES_NAMED).map(({ file }) => file.name)
			}
		});
	}
	if (relayed.unshownAttachments > 0 || missedFiles.length > MAX_FILES_NAMED) {
		notices.push({ key: 'attachments', notice: { kind: 'attachmentsNotShown' } });
	}
	const noticeIds: string[] = [];
	for (const { key, notice } of notices) {
		const noticeTransactionId = `${transactionId}.notice.${key}`;
		const sent = await deps.gateway.sendNotice(
			room.roomId,
			renderNotice(notice, deps.bridgeLanguage),
			noticeTransactionId,
			shown,
			sentAt
		);
		if (sent.ok) noticeIds.push(sent.value);
		else if (sent.failure.kind === 'transient') {
			return handleHomeserverFailure(sent.failure, 'notice', roomIds);
		} else deps.logger.warn(makeFailureIds(sent.failure, roomIds), 'notice not sent');
	}
	const [firstNoticeId = null] = noticeIds;
	const eventId = shown ?? firstNoticeId;
	const copiedBytes = copies.getCopied();
	const handledIds = {
		...roomIds,
		images: message.images.length,
		imagesShown: shownImages.length,
		files: message.files.length,
		filesShown: shownFiles.length,
		attachmentsNotShown: relayed.unshownAttachments
	};
	return {
		kind: 'handled',
		outcome: shown === null ? 'unsupported' : 'relayed',
		relayed:
			relayed.isRelayed || eventId === null
				? null
				: {
						mapped: {
							teamsChatId: message.chatId,
							teamsMessageId: message.id,
							eventId,
							direction: 'teams_to_matrix',
							// The message crosses as Teams serves it, its edits made: a later update shows
							// only an edit made after this one.
							handledEditAt: message.editedAt
						},
						postedAt: relayed.redactedAt === null ? message.createdAt : null
					},
		images: [
			...shownImages,
			...shownFiles,
			...[...missed, ...missedFiles].map(({ key }) => makeHandledImage(message, key, null))
		],
		copied: copiedBytes === 0 ? null : { teamsChatId: message.chatId, bytes: copiedBytes },
		reactions: NO_REACTION_CHANGES,
		ids: eventId === null ? handledIds : { ...handledIds, eventId }
	};
}

// Shows the reactions of a message the bridge carried either way, on the event the message map holds
// for it, in its chat's portal room: an internal user's message changes in Teams by its edit and
// its reactions (below), and a Teams user's message by its reactions as by its images. Teams lists
// a message's reactions as they are, so a missed notification costs a reaction no more than until
// the next one of the message.
async function relayMappedReactions(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	sentReactions: SentReactions,
	ids: LogIds
): Promise<Handling> {
	return withReactions(deps, message, makeHandled('unsupported', ids), true, sentReactions);
}

// A message an internal user sent from Twake Chat, which the bridge carried to Teams, follows what
// its writer changes there (#428): their edit of its text replaces the text its event shows, as an
// edit of a message they wrote in Teams does, by its sender, themselves, in their name, and does
// not go back to Teams. Its reactions follow too. A message the room no longer shows, because its
// deletion in Teams redacted it or its writer deleted it in Twake Chat, which Teams does not know,
// is edited no more (showEdit): it stays gone if its writer undoes the deletion in Teams.
async function followSentMessage(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	sentEvents: MappedEvents | null,
	sentReactions: SentReactions,
	ids: LogIds
): Promise<Handling> {
	const { editedAt } = message;
	if (sentEvents === null || editedAt === null || !isNewEdit(editedAt, sentEvents)) {
		return relayMappedReactions(deps, message, sentReactions, ids);
	}
	const author = await findWriterLink(deps, message.sender);
	const edit = await showEdit(deps, message, editedAt, sentEvents, author, ids);
	if (edit.kind !== 'handled' || edit.outcome === 'failed') return edit;
	if (edit.outcome === 'edited') return withReactions(deps, message, edit, true, sentReactions);
	return relayMappedReactions(deps, message, sentReactions, ids);
}

// A message deleted in Teams: as Teams serves it, or, once it no longer does, as its notification
// names it, which tells no sender.
type DeletedMessage = Pick<TeamsMessage, 'chatId' | 'id' | 'sender'>;

// A message its writer deleted in Teams disappears from the portal room, whichever way the bridge
// carried it: each event posted of it, its text, images and files, is redacted by its sender, the
// writer's ghost, or the writer themselves when they are a linked internal user, in their name
// (#7), then each reaction the room shows of it is taken back, as when Teams no longer lists it. A
// message posted before its writer linked is still its ghost's to redact, and, in a group, the
// bridge bot's, where that ghost left the room once the writer linked (posters.ts). An event whose
// sender the bridge has no right to act as, as an internal user's after their link ended, stays,
// and is logged. A message whose sender nothing names goes whole, whoever posted its events, by
// whoever holds the room's power. The bridge bot's notices about the message stay. Each event is read
// first, as the bridge bot in a group and in a 1:1 as the room's ghost, or the internal user for a
// room that names none (posters.ts), as for a reaction, to find who posted it and whether a redaction
// emptied it already, so that the deletion handled again redacts nothing twice. A failure that may
// pass later holds the notification back, whose redactions go again with the same transaction ids; an
// event the homeserver refuses for good stays, and the others go.
async function redactDeletedMessage(
	deps: TeamsToMatrixDeps,
	message: DeletedMessage,
	mappedEvents: MappedEvents,
	sentReactions: SentReactions,
	ids: LogIds
): Promise<Handling> {
	const [firstEventId] = mappedEvents.eventIds;
	const room = await fetchPortalRoom(deps.database, message.chatId);
	if (room === null || firstEventId === undefined) return makeHandled('unsupported', ids);
	const roomIds = { ...ids, roomId: room.roomId };
	if (mappedEvents.redactedAt === null) {
		await saveMessageRedaction(deps.database, message.chatId, message.id);
	}
	const author = await findWriterLink(deps, message.sender);
	const reader = makeEventReader(deps.ghosts, room, message.sender, author);
	const correlationId = makeTeamsCorrelationId(message.chatId, message.id);
	// The replacements of its text, an edit's new text included, go with it, and first: Synapse lists
	// no replacement of a redacted event (probe on the black-box suite's Synapse, 2026-12-13), so a
	// pass stopped after the text's redaction would leave them.
	const listed = await deps.gateway.listReplacementIds(reader, room.roomId, firstEventId);
	const firstIds = { ...roomIds, eventId: firstEventId };
	if (!listed.ok && listed.failure.kind === 'transient') {
		return handleHomeserverFailure(listed.failure, 'redaction', firstIds);
	}
	if (!listed.ok) deps.logger.warn(makeFailureIds(listed.failure, firstIds), 'edits not redacted');
	const replacementIds = listed.ok ? listed.value : [];
	let redacted = 0;
	for (const eventId of [...replacementIds, ...mappedEvents.eventIds]) {
		const eventIds = { ...roomIds, eventId };
		// A file the internal user sent from Twake Chat has a file URL, which a redaction ends once it
		// reaches the transactions endpoint, but not one the bridge made in their name. It ends first,
		// whatever becomes of the redaction: the deletion in Teams took the message that carried it, and
		// a pass that stopped after the redaction would not end it.
		const fileUrlId = await endFileUrlOfEvent(deps.database, room.roomId, eventId);
		if (fileUrlId !== null) deps.logger.info({ ...eventIds, fileUrlId }, 'file URL ended');
		const read = await deps.gateway.fetchEvent(reader, room.roomId, eventId);
		if (!read.ok && read.failure.kind === 'transient') {
			return handleHomeserverFailure(read.failure, 'redaction', eventIds);
		}
		if (!read.ok) {
			deps.logger.warn(makeFailureIds(read.failure, eventIds), 'event not redacted');
			continue;
		}
		const { sender } = read.value;
		if (sender === deps.gateway.botUserId || isRedactedMessage(read.value)) continue;
		const redactor =
			message.sender === null
				? makeRedactorOfRoom(deps.ghosts, room)
				: makeRedactorOfSender(deps.ghosts, room, sender, author, deps.gateway);
		if (redactor.kind === 'nobody') {
			deps.logger.info({ ...eventIds, reason: 'author not linked' }, 'event not redacted');
			continue;
		}
		const transactionId = `${correlationId}.redaction.${computeDigest(eventId)}`;
		// The bridge bot is no poster: the call takes it for none, as a read does.
		const done = await deps.gateway.redactEvent(
			redactor.kind === 'bot' ? null : redactor.poster,
			room.roomId,
			eventId,
			transactionId
		);
		if (!done.ok && done.failure.kind === 'transient') {
			return handleHomeserverFailure(done.failure, 'redaction', eventIds);
		}
		if (done.ok) redacted += 1;
		else deps.logger.warn(makeFailureIds(done.failure, eventIds), 'event not redacted');
	}
	// Listing no reaction, the message takes back each one the room shows, whoever set it, those an
	// internal user set from Twake Chat included. A deleted message lists no more later: none is left
	// aside for a late listing.
	const takenBack = await relayReactions(deps, {
		message: { chatId: message.chatId, id: message.id, reactions: [] },
		room,
		eventId: firstEventId,
		ids: roomIds,
		sentReactions,
		isListingFinal: true
	});
	if (takenBack.kind !== 'done') return handleUnfinishedReactions(takenBack, roomIds);
	const reactionsHidden = countReactionsTakenBack(takenBack.changes);
	if (redacted === 0 && reactionsHidden === 0) return makeHandled('duplicate', roomIds);
	return {
		kind: 'handled',
		outcome: 'deleted',
		relayed: null,
		images: [],
		copied: null,
		reactions: takenBack.changes,
		ids: { ...roomIds, eventsRedacted: redacted, reactionsHidden }
	};
}

// An edit the bridge has not handled yet: Teams moves the time of the last edit at each one.
function isNewEdit(editedAt: Date, mappedEvents: MappedEvents): boolean {
	const { handledEditAt } = mappedEvents;
	return handledEditAt === null || handledEditAt.getTime() < editedAt.getTime();
}

// Why an edit changes nothing in the portal room.
type EditSkipReason =
	| 'text not shown'
	| 'text emptied'
	| 'text unchanged'
	| 'event redacted'
	| 'author not linked'
	| 'ghost left';

// The edits the portal room cannot show, which its internal user is told of (#11); one that left
// the text as it was changed nothing they would see, and one of a message the room no longer shows,
// or one the bridge could show but for an account to act as, has nothing to tell. An edit of a
// message whose ghost left the room is told: the room keeps showing what Teams no longer does.
const NOTICED_EDITS: ReadonlySet<EditSkipReason> = new Set([
	'text not shown',
	'text emptied',
	'ghost left'
]);

// An edit of a message's text shows in the portal room as a replacement of its text event, sent by
// whoever posted that event, its sender: the writer's ghost, or the writer themselves when they are a
// linked internal user, in their name (#7), once per time Teams says the message was edited, whether
// the bridge relayed the message from Teams or the writer sent it from Twake Chat (#428). A message
// posted before its writer linked is still their ghost's. The text the room shows, its latest
// replacement's or the event's own, tells an edit of the text from one that left it as it was, as an
// edit of the images or files alone; that one changes nothing, as an edit of a message whose text
// did not cross, as an image or a file sent from Twake Chat is, or that took all its text away:
// those are logged and recorded as handled, and count unsupported unless something else crosses. So
// is an edit of an event a redaction emptied, and of one whose sender the bridge has no right to act
// as, as an internal user's after their link ended, or whose sender is a ghost that left the room,
// as the writer's does once they linked: only the sender may replace an event, so that the edit is
// not sent, and ends unsupported rather than failed (#17). Of a message whose first event a ghost or
// the linked internal user who wrote it posted, an edit of a message whose text did not cross, or
// that took all its text away, or whose ghost left, gets a notice of the bridge bot in reply to that
// event, since the room keeps showing what Teams no longer does (#11); a notice of the bot's own,
// standing for a message nothing else of crossed, gets none, as a reply to it would read as about
// the notice. An edit that makes the text longer than an event may be shows its beginning, with the
// notice of a long message. A failure that may pass later holds the notification back, whose
// replacement or notice goes again with the same transaction id; a refusal for good counts failed
// and is recorded as handled too, so that the message's later updates, as its reactions, still cross.
async function showEdit(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	editedAt: Date,
	mappedEvents: MappedEvents,
	author: LinkRow | null,
	ids: LogIds
): Promise<Handling> {
	const [eventId] = mappedEvents.eventIds;
	const room = await fetchPortalRoom(deps.database, message.chatId);
	if (room === null || eventId === undefined) return makeHandled('unsupported', ids);
	const eventIds = { ...ids, roomId: room.roomId, eventId };
	const reader = makeEventReader(deps.ghosts, room, message.sender, author);
	const read = await deps.gateway.fetchEvent(reader, room.roomId, eventId);
	if (!read.ok) return handleEditFailure(deps, message, editedAt, read.failure, eventIds);
	const { text, isCut } = fitEventText(computePlainText(message.body));
	const isBotEvent = read.value.sender === deps.gateway.botUserId;
	const shown = isBotEvent ? null : findShownText(read.value);
	// Only the event's sender may replace it: null for an account the bridge has no right to act as.
	const poster = makePosterOfSender(read.value.sender, author, deps.gateway);
	const reason = isRedactedMessage(read.value) ? 'event redacted' : findEditSkipReason(shown, text);
	// A ghost that left the room, as the writer's does once they linked (#17), cannot replace its
	// event, and no one may in its place: the edit would be refused.
	const isGhostGone =
		reason === null &&
		poster?.kind === 'ghost' &&
		(await isGhostOutOfRoom(deps, room.roomId, poster.userId));
	// The replaced event's digest keeps the replacement apart from one of the same edit time sent to
	// an event the message had before its deletion was undone, and so does the notice's.
	const correlationId = makeTeamsCorrelationId(message.chatId, message.id);
	const editTransactionKey = `${computeDigest(eventId)}.${String(editedAt.getTime())}`;
	if (reason !== null || poster === null || isGhostGone) {
		const skipped: EditSkipReason =
			reason ?? (poster === null ? 'author not linked' : 'ghost left');
		if (NOTICED_EDITS.has(skipped) && !isBotEvent) {
			const notice = renderNotice({ kind: 'editNotShown' }, deps.bridgeLanguage);
			const transactionId = `${correlationId}.edit-notice.${editTransactionKey}`;
			const sent = await deps.gateway.sendNotice(room.roomId, notice, transactionId, eventId, null);
			if (!sent.ok && sent.failure.kind === 'transient') {
				return handleHomeserverFailure(sent.failure, 'notice', eventIds);
			}
			if (!sent.ok) deps.logger.warn(makeFailureIds(sent.failure, eventIds), 'notice not sent');
		}
		deps.logger.info({ ...eventIds, reason: skipped }, 'edit not shown');
		await saveMessageEdit(deps.database, message.chatId, message.id, editedAt);
		return makeHandled('unsupported', eventIds);
	}
	// The notice goes first: once the edit shows, a notification that comes again finds the text as it
	// is, and would tell nothing.
	if (isCut && shown !== null && !isCutText(shown)) {
		const noticed = await deps.gateway.sendNotice(
			room.roomId,
			renderNotice({ kind: 'textCut' }, deps.bridgeLanguage),
			`${correlationId}.edit-notice.${editTransactionKey}`,
			eventId,
			null
		);
		if (!noticed.ok && noticed.failure.kind === 'transient') {
			return handleHomeserverFailure(noticed.failure, 'notice', eventIds);
		}
		if (!noticed.ok) deps.logger.warn(makeFailureIds(noticed.failure, eventIds), 'notice not sent');
	}
	const transactionId = `${correlationId}.edit.${editTransactionKey}`;
	const sent = await deps.gateway.sendTextEdit(poster, room.roomId, eventId, text, transactionId);
	if (!sent.ok) return handleEditFailure(deps, message, editedAt, sent.failure, eventIds);
	await saveMessageEdit(deps.database, message.chatId, message.id, editedAt);
	return {
		kind: 'handled',
		outcome: 'edited',
		relayed: null,
		images: [],
		copied: null,
		reactions: NO_REACTION_CHANGES,
		ids: { ...eventIds, editEventId: sent.value }
	};
}

function findEditSkipReason(shown: string | null, text: string): EditSkipReason | null {
	if (shown === null) return 'text not shown';
	if (text === '') return 'text emptied';
	if (shown === text) return 'text unchanged';
	return null;
}

// Whether the ghost is out of the room, as the bridge bot reads its membership: one that left, or
// was never in, sends nothing there. False when the homeserver does not say, so that the edit is
// sent and a refusal is told as before.
async function isGhostOutOfRoom(
	deps: TeamsToMatrixDeps,
	roomId: string,
	ghostUserId: string
): Promise<boolean> {
	const membership = await deps.gateway.fetchMembership(null, roomId, ghostUserId);
	return membership.ok && membership.value !== 'join';
}

async function handleEditFailure(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	editedAt: Date,
	failure: HomeserverFailure,
	ids: LogIds
): Promise<Handling> {
	if (failure.kind !== 'transient') {
		await saveMessageEdit(deps.database, message.chatId, message.id, editedAt);
	}
	return handleHomeserverFailure(failure, 'edit', ids);
}

// Keeps the portal room's reactions to a message the bridge carried in step with the ones Teams
// lists, on the event the message map holds for it, or on the first event this handling posted, so
// that a read that brings an image and a reaction, or a message's first relay, shows its reactions
// too. A failure that may pass later holds the notification back, whose sends go again with the same
// transaction ids, and so does a reaction the bridge set a moment ago that the message does not list
// yet, until Teams had the time to list it (reactions.ts).
async function withReactions(
	deps: TeamsToMatrixDeps,
	message: TeamsMessage,
	handled: Handling,
	isRelayed: boolean,
	sentReactions: SentReactions
): Promise<Handling> {
	if (handled.kind !== 'handled') return handled;
	if (!isRelayed && message.reactions.length === 0) return handled;
	const [eventId, room] = await Promise.all([
		isRelayed
			? fetchFirstMappedEventId(deps.database, message.chatId, [message.id])
			: (handled.relayed?.mapped.eventId ?? null),
		fetchPortalRoom(deps.database, message.chatId)
	]);
	if (eventId === null || room === null) return handled;
	const roomIds = { ...handled.ids, roomId: room.roomId };
	const synced = await relayReactions(deps, {
		message,
		room,
		eventId,
		ids: roomIds,
		sentReactions,
		isListingFinal: false
	});
	if (synced.kind !== 'done') return handleUnfinishedReactions(synced, roomIds);
	const { shown } = synced.changes;
	const hiddenCount = countReactionsTakenBack(synced.changes);
	const changed = shown.length + hiddenCount > 0;
	return {
		...handled,
		outcome: changed && handled.outcome === 'unsupported' ? 'reactions' : handled.outcome,
		reactions: synced.changes,
		ids: changed
			? { ...roomIds, reactionsShown: shown.length, reactionsHidden: hiddenCount }
			: handled.ids
	};
}

// A reaction handling that did not end: a failure of the homeserver, which holds the notification
// back as any other, or a reaction left aside until Teams had the time to list it, for which the
// message is read again once it is over.
function handleUnfinishedReactions(
	unfinished: Exclude<ReactionHandling, { readonly kind: 'done' }>,
	ids: LogIds
): Handling {
	return unfinished.kind === 'postponed'
		? handleHomeserverFailure(unfinished.failure, 'reaction', ids)
		: makePostponed(
				{ reason: 'reaction not listed yet', call: null, waitMs: unfinished.waitMs },
				ids
			);
}

function makeHandledImage(
	message: TeamsMessage,
	imageKey: string,
	eventId: string | null
): HandledImage {
	return { teamsChatId: message.chatId, teamsMessageId: message.id, imageKey, eventId };
}

// Reads each image of the message and uploads it as the ghost. A read Teams refuses, content of
// another type than an image, or an upload the homeserver refuses for good, such as one past its
// size limit, is missed. A read that may pass later, or an upload the homeserver answered with a
// server error, postpones the message while its notification may wait, and is missed past its
// bounds, so that the rest of the message crosses; an upload the homeserver did not answer
// postpones it with no bound. A read whose access token Microsoft refused broke the link: the
// message waits for the relink. Images beyond the bound of a message, or that come when the time of
// its notification or its chat's day is used, are missed with no call to Microsoft, and one larger
// than what the day still takes is read but not uploaded.
async function uploadImages(
	deps: TeamsToMatrixDeps,
	source: ImageSource
): Promise<UploadedImages | Postponed | Waiting> {
	const uploaded: UploadedImage[] = [];
	const missed: PendingImage[] = [];
	const budget = makeReadBudget(MAX_IMAGES_READ, source.isOutOfTime, source.copies);
	for (const pending of source.images) {
		if (!budget.take()) {
			missed.push(pending);
			continue;
		}
		const upload = await uploadImage(deps, source, pending);
		if (upload.kind === 'postponed' || upload.kind === 'waiting') return upload;
		if (upload.kind === 'missed') missed.push(pending);
		else uploaded.push({ ...pending, upload: upload.image });
	}
	const unread = budget.summarize(source.images.length);
	if (unread !== null) {
		deps.logger.warn(
			{ ...source.ids, images: source.images.length, unread: unread.count, reason: unread.reason },
			'images left unread'
		);
	}
	return { kind: 'uploaded', uploaded, missed };
}

async function uploadImage(
	deps: TeamsToMatrixDeps,
	{ access, message, poster, copies, mayWait, ids }: ImageSource,
	{ index, image }: PendingImage
): Promise<ImageUpload> {
	const imageIds = { ...ids, image: index };
	const read = await deps.adapter.readImage(access, message.chatId, message.id, image.id);
	if (!read.ok) {
		const call = makeFailedCall('readImage', read);
		countRateLimited(deps.metrics, call);
		if (call.failure === 'SIGN_IN_REQUIRED') return { kind: 'waiting', ids };
		const cause = { reason: `image ${call.failure}`, call };
		if (isTemporary(call.failure) && mayWait(cause)) return makePostponed(cause, ids);
		deps.logger.warn({ ...imageIds, failure: read.failure }, 'image not read');
		return MISSED;
	}
	const fileName = makeImageFileName(index, read.value.contentType);
	if (fileName === null) {
		deps.logger.warn({ ...imageIds, failure: 'not a type shown as an image' }, 'image not read');
		return MISSED;
	}
	const { byteLength } = read.value.bytes;
	if (byteLength > copies.getLeft()) {
		deps.logger.warn({ ...imageIds, failure: 'larger than what the day takes' }, 'image not read');
		return MISSED;
	}
	const upload = await deps.gateway.uploadMedia(poster, { ...read.value, fileName });
	if (upload.ok) {
		copies.add(byteLength);
		return { kind: 'uploaded', image: toImageMessage(image, read.value, upload.value, fileName) };
	}
	const failureIds = makeFailureIds(upload.failure, imageIds);
	if (upload.failure.kind === 'transient') {
		const cause = makeUploadFailure(upload.failure.status);
		if (!isBounded(cause) || mayWait(cause)) return makePostponed(cause, failureIds);
	}
	deps.logger.warn(failureIds, 'image not uploaded');
	return MISSED;
}

// The image's file name, after its place in the message and its media type; null for content of a
// type that the portal room does not show as an image.
function makeImageFileName(index: number, contentType: string): string | null {
	const extension = findImageExtension(contentType);
	return extension === null ? null : `image-${index + 1}.${extension}`;
}

function toImageMessage(
	image: MessageImage,
	content: ImageContent,
	contentUri: string,
	fileName: string
): ImageMessage {
	return {
		contentUri,
		fileName,
		mimetype: content.contentType,
		size: content.bytes.byteLength,
		width: image.width,
		height: image.height
	};
}

// The link of the message's writer when they are a linked internal user, whose events show under
// their own Matrix account (#7); null for a Teams user without a link, and for a message with no
// known writer.
async function findWriterLink(
	deps: TeamsToMatrixDeps,
	writer: TeamsUser | null
): Promise<LinkRow | null> {
	if (writer === null) return null;
	const [link = null] = await fetchMemberLinks(deps.database, [writer]);
	return link;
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
		case 'SIGN_IN_REQUIRED':
			return { kind: 'waiting', ids };
		case 'REFUSED':
		case 'UNKNOWN':
		case 'CREDENTIALS_REJECTED':
		case 'QUOTA_REACHED':
			return makeHandled('failed', { ...ids, reason });
		case 'RATE_LIMITED':
		case 'TRANSIENT':
			return makePostponed({ reason, call }, ids);
	}
}

// A portal room that did not open: one the bridge found encrypted, which it relays no more (#12),
// one that closed since the message was read, which leaves the chat bridged no more, or the step
// that failed.
function handleUnopenedRoom(
	room: FailedStep | EncryptedPortalRoom | ClosedPortalRoom,
	ids: LogIds
): Handling {
	if (room.step === 'closed') return makeHandled('not_bridged', ids);
	return room.step === 'encrypted'
		? makeHandled('encrypted', { ...ids, roomId: room.roomId })
		: handleHomeserverFailure(room.failure, room.step, ids);
}

function handleHomeserverFailure(failure: HomeserverFailure, step: string, ids: LogIds): Handling {
	const failureIds = makeFailureIds(failure, ids);
	return failure.kind === 'transient'
		? makePostponed({ reason: `${step} failed`, call: null }, failureIds)
		: makeHandled('failed', failureIds);
}

function makeHandled(outcome: NotificationOutcome, ids: LogIds): Handling {
	return {
		kind: 'handled',
		outcome,
		relayed: null,
		images: [],
		copied: null,
		reactions: NO_REACTION_CHANGES,
		ids
	};
}

function makePostponed(cause: TemporaryFailure, ids: LogIds): Postponed {
	return { kind: 'postponed', cause, ids };
}
