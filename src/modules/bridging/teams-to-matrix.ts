import { and, eq, or, sql } from 'drizzle-orm';

import {
	makeFailureIds,
	type HomeserverFailure,
	type HomeserverGateway,
	type ImageMessage
} from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import { renderNotice } from '../../notices.js';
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
	isTemporary,
	makeFailedCall,
	type FailedCall,
	type TemporaryFailure
} from './retry.js';
import { computePlainText } from './text.js';

// The extension of an image's file name is its media type's subtype, but for these.
const IMAGE_EXTENSIONS: ReadonlyMap<string, string> = new Map([
	['jpeg', 'jpg'],
	['svg+xml', 'svg']
]);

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

// Whether a notification that met this temporary failure at Teams may still wait for a later
// attempt, within its retry bounds.
export type MayWait = (call: FailedCall) => boolean;

// What became of a notified message; a postponed one may pass on a later attempt.
export type Handling =
	| {
			readonly kind: 'handled';
			readonly outcome: NotificationOutcome;
			readonly relayed: MappedMessage | null;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

type Postponed = Extract<Handling, { readonly kind: 'postponed' }>;

// An image of the message, read and uploaded, with its place among the message's images.
interface UploadedImage {
	readonly index: number;
	readonly image: ImageMessage;
}

interface UploadedImages {
	readonly kind: 'uploaded';
	readonly uploaded: readonly UploadedImage[];
	// The images that will not cross: Teams refused their read, or the homeserver their upload.
	readonly missed: number;
}

// What became of one image: uploaded, missed, or waiting with its message.
type ImageUpload =
	| { readonly kind: 'uploaded'; readonly image: ImageMessage }
	| { readonly kind: 'missed' }
	| Postponed;

const MISSED: ImageUpload = { kind: 'missed' };

// The message to relay, read with the link's access, and whether its notification may wait for a
// read Teams did not serve yet.
interface RelayedMessage {
	readonly access: LinkAccess;
	readonly message: TeamsMessage;
	readonly mayWait: MayWait;
	readonly ids: LogIds;
}

// The message whose images the ghost uploads.
interface ImageSource extends RelayedMessage {
	readonly ghostUserId: string;
}

type LinkRow = typeof links.$inferSelect;

type Decision =
	| { readonly kind: 'skip'; readonly outcome: NotificationOutcome }
	| { readonly kind: 'relay'; readonly sender: ChatMember; readonly recipient: LinkRow };

// Relays a message a Teams user without a link wrote in a 1:1 with a linked internal user: the
// ghost of the Teams user creates the portal room once, as a direct chat with the internal user,
// carries the Teams user's name there, and posts the message's text as plain text, then each image
// pasted in it. The bridge reads only what the notification names, with the access of the link
// whose subscription sent it.
export async function bridgeNotifiedMessage(
	deps: TeamsToMatrixDeps,
	notified: NotifiedMessage,
	accesses: AccessCache,
	mayWait: MayWait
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
	// A message with neither text nor an image Teams hosts, such as a file alone, waits for #81.
	const text = computePlainText(message.body);
	if (text === '' && message.images.length === 0) return makeHandled('unsupported', ids);
	return relay(deps, { access: fresh.access, message, mayWait, ids }, text, decision);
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

// The images are read and uploaded before anything is posted, so that a read Teams throttles holds
// the message back whole while its notification may wait. An image that will not cross leaves the
// rest of the message to cross, followed by a notice of the bridge bot in reply to its first
// event. That event stands for the message in the message map, or the notice when nothing else
// crossed, so that a notification Graph repeats posts nothing twice.
async function relay(
	deps: TeamsToMatrixDeps,
	relayed: RelayedMessage,
	text: string,
	decision: Extract<Decision, { kind: 'relay' }>
): Promise<Handling> {
	const { message, ids } = relayed;
	const { sender, recipient } = decision;
	const room = await ensurePortalRoom(deps, message.chatId, sender, recipient.matrixUserId, ids);
	if (!room.ok) return handleHomeserverFailure(room.failure, room.step, ids);
	const ghostUserId = room.ghost.userId;
	const roomIds = { ...ids, roomId: room.roomId };
	const images = await uploadImages(deps, { ...relayed, ghostUserId, ids: roomIds });
	if (images.kind === 'postponed') return images;
	// The same Teams message always gets the same transaction ids, from its correlation id: a send
	// the bridge repeats after a stop then gets the event the homeserver already made
	// (architecture.md).
	const transactionId = makeTeamsCorrelationId(message.chatId, message.id);
	const shownIds: string[] = [];
	if (text !== '') {
		const sent = await deps.gateway.sendText(ghostUserId, room.roomId, text, transactionId);
		if (!sent.ok) return handleHomeserverFailure(sent.failure, 'send', roomIds);
		shownIds.push(sent.value);
	}
	let { missed } = images;
	let imagesShown = 0;
	for (const { index, image } of images.uploaded) {
		const imageTransactionId = `${transactionId}.image${index}`;
		const sent = await deps.gateway.sendImage(ghostUserId, room.roomId, image, imageTransactionId);
		if (sent.ok) {
			shownIds.push(sent.value);
			imagesShown += 1;
		} else if (sent.failure.kind === 'transient') {
			return handleHomeserverFailure(sent.failure, 'send image', roomIds);
		} else {
			missed += 1;
			deps.logger.warn(
				{ ...makeFailureIds(sent.failure, roomIds), image: index },
				'image not sent'
			);
		}
	}
	const [shown = null] = shownIds;
	let noticeId: string | null = null;
	if (missed > 0) {
		const notice = renderNotice({ kind: 'imagesNotShown', count: missed });
		const noticeTransactionId = `${transactionId}.notice`;
		const sent = await deps.gateway.sendNotice(room.roomId, notice, noticeTransactionId, shown);
		if (sent.ok) noticeId = sent.value;
		else if (sent.failure.kind === 'transient') {
			return handleHomeserverFailure(sent.failure, 'notice', roomIds);
		} else deps.logger.warn(makeFailureIds(sent.failure, roomIds), 'notice not sent');
	}
	const eventId = shown ?? noticeId;
	const handledIds = { ...roomIds, images: message.images.length, imagesShown };
	return {
		kind: 'handled',
		outcome: shown === null ? 'unsupported' : 'relayed',
		relayed:
			eventId === null
				? null
				: {
						teamsChatId: message.chatId,
						teamsMessageId: message.id,
						eventId,
						direction: 'teams_to_matrix'
					},
		ids: eventId === null ? handledIds : { ...handledIds, eventId }
	};
}

// Reads each image of the message and uploads it as the ghost. A read Teams refuses, content of
// another type than an image, or an upload the homeserver refuses for good, such as one past its
// size limit, is missed. A read that may pass later postpones the message while its notification
// may wait, and is missed past its bounds, so that the rest of the message crosses; an upload that
// may pass later postpones it.
async function uploadImages(
	deps: TeamsToMatrixDeps,
	source: ImageSource
): Promise<UploadedImages | Postponed> {
	const uploaded: UploadedImage[] = [];
	let missed = 0;
	for (const [index, image] of source.message.images.entries()) {
		const upload = await uploadImage(deps, source, index, image);
		if (upload.kind === 'postponed') return upload;
		if (upload.kind === 'missed') missed += 1;
		else uploaded.push({ index, image: upload.image });
	}
	return { kind: 'uploaded', uploaded, missed };
}

async function uploadImage(
	deps: TeamsToMatrixDeps,
	{ access, message, ghostUserId, mayWait, ids }: ImageSource,
	index: number,
	image: MessageImage
): Promise<ImageUpload> {
	const imageIds = { ...ids, image: index };
	const read = await deps.adapter.readImage(access, message.chatId, message.id, image.id);
	if (!read.ok) {
		const call = makeFailedCall('readImage', read);
		countRateLimited(deps.metrics, call);
		if (isTemporary(call.failure) && mayWait(call)) {
			return makePostponed({ reason: `image ${call.failure}`, call }, ids);
		}
		deps.logger.warn({ ...imageIds, failure: read.failure }, 'image not read');
		return MISSED;
	}
	const fileName = makeImageFileName(index, read.value.contentType);
	if (fileName === null) {
		deps.logger.warn({ ...imageIds, failure: 'not an image' }, 'image not read');
		return MISSED;
	}
	const upload = await deps.gateway.uploadMedia(ghostUserId, { ...read.value, fileName });
	if (upload.ok) {
		return { kind: 'uploaded', image: toImageMessage(image, read.value, upload.value, fileName) };
	}
	const failureIds = makeFailureIds(upload.failure, imageIds);
	if (upload.failure.kind === 'transient') {
		return makePostponed({ reason: 'upload failed', call: null }, failureIds);
	}
	deps.logger.warn(failureIds, 'image not uploaded');
	return MISSED;
}

// The image's file name, after its place in the message and its media type's subtype; null for
// content of another type than an image.
function makeImageFileName(index: number, contentType: string): string | null {
	const [type, subtype = ''] = contentType.split('/');
	if (type !== 'image' || subtype === '') return null;
	const extension = IMAGE_EXTENSIONS.get(subtype) ?? subtype.replace(/[^a-z0-9]/g, '');
	return `image-${index + 1}.${extension}`;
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

function makePostponed(cause: TemporaryFailure, ids: LogIds): Postponed {
	return { kind: 'postponed', cause, ids };
}
