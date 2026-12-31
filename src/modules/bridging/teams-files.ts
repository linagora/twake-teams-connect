import {
	makeFailureIds,
	type FileMessage,
	type HomeserverGateway,
	type Poster
} from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import type { LinkAccess, MessageFile, TeamsUser } from '../../product/port.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import type { DailyCopies } from './daily-copies.js';
import type { LinkRow } from './member-links.js';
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
import { makeReadBudget, type IsOutOfTime, type ReadBudget } from './read-budget.js';

export interface FileRelayDeps extends LinkAccessDeps {
	readonly gateway: HomeserverGateway;
}

// A file of the message the bridge has not handled yet, with its place among the message's files
// and its key.
export interface PendingFile {
	readonly index: number;
	readonly file: MessageFile;
	readonly key: string;
}

// A file of the message, read and uploaded.
export interface UploadedFile extends PendingFile {
	readonly upload: FileMessage;
}

// The message's files, uploaded or missed, or the failure that holds the message back while its
// notification may wait, or until the relink of its link, which broke.
export type FileUploads =
	| {
			readonly kind: 'uploaded';
			readonly uploaded: readonly UploadedFile[];
			readonly missed: readonly PendingFile[];
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds }
	| { readonly kind: 'waiting'; readonly ids: LogIds };

// The files the poster uploads, with the files access of the link whose subscription notified the
// message, what the chat's day still takes, the message's writer, and the links of the chat's internal
// users, to whom the portal room shows the files.
export interface FileSource {
	readonly linkId: string;
	readonly accesses: AccessCache;
	readonly poster: Poster;
	readonly files: readonly PendingFile[];
	readonly copies: DailyCopies;
	readonly writer: TeamsUser | null;
	readonly recipients: readonly LinkRow[];
	readonly mayWait: MayWait;
	readonly isOutOfTime: IsOutOfTime;
	readonly ids: LogIds;
}

// The image types a file crosses as an image of, which Twake Chat shows in the room, as it showed a
// PNG in the trial of 2026-12-12, each with the extension of its file name; a file of any other type,
// an SVG or a HEIC image included, crosses as a file (decisions, 2026-12-12). An image pasted in a
// message crosses as an image of these types alone, and is told as not shown otherwise.
const IMAGE_FILE_TYPES: ReadonlyMap<string, string> = new Map([
	['image/png', 'png'],
	['image/jpeg', 'jpg'],
	['image/gif', 'gif'],
	['image/webp', 'webp']
]);

export function isShownAsImage(file: FileMessage): boolean {
	return IMAGE_FILE_TYPES.has(file.mimetype);
}

// The extension of the file name of an image of this media type, or null when the portal room shows
// no image of that type.
export function findImageExtension(mediaType: string): string | null {
	return IMAGE_FILE_TYPES.get(mediaType) ?? null;
}

type FileUpload =
	| { readonly kind: 'uploaded'; readonly file: FileMessage }
	| { readonly kind: 'missed' }
	| Extract<FileUploads, { readonly kind: 'postponed' | 'waiting' }>;

const MISSED: FileUpload = { kind: 'missed' };

// Whether the chat's internal users open a file in Teams, or the failure that holds the message back.
type Readers =
	| { readonly kind: 'all' }
	| { readonly kind: 'some' }
	| Extract<FileUploads, { kind: 'postponed' }>;

// The largest upload of a homeserver that names none: Synapse's default max_upload_size, "50M"
// (synapse/config/repository.py of matrixdotorg/synapse:v1.160.0, read 2026-12-12), which its
// parse_size reads as 50 × 1024 × 1024 bytes.
const DEFAULT_UPLOAD_LIMIT_BYTES = 50 * 1024 * 1024;

// The largest file the bridge reads, whatever the homeserver takes: it holds each file whole in
// memory between Teams and the homeserver, in a pod of 1 GiB (charts/twake-teams-connect/values.yaml;
// decisions, 2026-12-12).
const MAX_FILE_BYTES = 100 * 1024 * 1024;

// The most files the bridge reads for one message: Teams lets a message carry 10 (Microsoft Learn,
// "Limits and specifications for Microsoft Teams", read 2026-12-31). The others are told as files
// that did not cross.
export const MAX_FILES_READ = 10;

// Reads each file with the link's files access, which a refresh asks for apart (decisions,
// 2026-12-12), and uploads it as the ghost, under its name. A file Teams will not serve, as in a
// tenant whose tenant admin did not consent to the files access, a file past the homeserver's
// upload limit or the bridge's, which the adapter does not download, and a file whose upload the
// homeserver refuses for good are missed. A failure at Teams that may pass later, or an upload the
// homeserver answered with a server error, postpones the message while its notification may wait,
// and misses the file past its bounds, so that the rest of the message crosses; an upload the
// homeserver did not answer postpones it with no bound. A link that broke since its message was
// read, or whose access token Microsoft refused to a file's read, holds the message back until its
// relink. Files beyond the bound of a message, or that come when the time of its notification or its
// chat's day is used, are missed with no call to Microsoft, and one larger than what the day still
// takes is missed without a download. A file that one of the chat's internal users may not open in
// Teams is missed too: the portal room would show it to them.
export async function uploadFiles(deps: FileRelayDeps, source: FileSource): Promise<FileUploads> {
	const { files, copies, ids } = source;
	if (files.length === 0) return { kind: 'uploaded', uploaded: [], missed: [] };
	const budget = makeReadBudget(MAX_FILES_READ, source.isOutOfTime, copies);
	// A notification whose time or whose chat's day is used asks Microsoft for nothing more, not even
	// the access its files need.
	if (!budget.hasLeft()) {
		logUnread(deps, budget, files.length, ids);
		return { kind: 'uploaded', uploaded: [], missed: files };
	}
	const fresh = await fetchCachedAccess(deps, source.linkId, source.accesses, ids, 'files');
	if (fresh.kind !== 'fresh') {
		if (fresh.kind === 'failed') {
			if (fresh.failure === 'SIGN_IN_REQUIRED') return { kind: 'waiting', ids };
			const call = makeFailedCall('refreshFileAccess', fresh);
			const cause = { reason: `file access ${call.failure}`, call };
			if (isTemporary(call.failure) && source.mayWait(cause)) return makePostponed(cause, ids);
			deps.logger.warn({ ...ids, failure: call.failure }, 'files not read');
		}
		return { kind: 'uploaded', uploaded: [], missed: files };
	}
	const limit = await deps.gateway.fetchUploadLimit();
	if (!limit.ok) {
		const failureIds = makeFailureIds(limit.failure, ids);
		if (limit.failure.kind === 'transient') {
			return makePostponed({ reason: 'upload limit failed', call: null }, failureIds);
		}
		deps.logger.warn(failureIds, 'upload limit not read');
	}
	const maxBytes = Math.min(
		(limit.ok ? limit.value : null) ?? DEFAULT_UPLOAD_LIMIT_BYTES,
		MAX_FILE_BYTES
	);
	const uploaded: UploadedFile[] = [];
	const missed: PendingFile[] = [];
	for (const pending of files) {
		if (!budget.take()) {
			missed.push(pending);
			continue;
		}
		const maxFileBytes = Math.min(maxBytes, copies.getLeft());
		const upload = await uploadFile(deps, source, fresh.access, pending, maxFileBytes);
		if (upload.kind === 'postponed' || upload.kind === 'waiting') return upload;
		if (upload.kind === 'missed') missed.push(pending);
		else uploaded.push({ ...pending, upload: upload.file });
	}
	logUnread(deps, budget, files.length, ids);
	return { kind: 'uploaded', uploaded, missed };
}

// One line for the files a message holds beyond what is read, whatever their number: their names
// are for the notice.
function logUnread(deps: FileRelayDeps, budget: ReadBudget, total: number, ids: LogIds): void {
	const unread = budget.summarize(total);
	if (unread === null) return;
	deps.logger.warn(
		{ ...ids, files: total, unread: unread.count, reason: unread.reason },
		'files left unread'
	);
}

async function uploadFile(
	deps: FileRelayDeps,
	source: FileSource,
	access: LinkAccess,
	{ index, file }: PendingFile,
	maxBytes: number
): Promise<FileUpload> {
	const { poster, copies, mayWait, ids } = source;
	const fileIds = { ...ids, file: index };
	const read = await deps.adapter.readFile(access, file, maxBytes);
	if (!read.ok) {
		const call = makeFailedCall('readFile', read);
		countRateLimited(deps.metrics, call);
		if (call.failure === 'SIGN_IN_REQUIRED') return { kind: 'waiting', ids };
		const cause = { reason: `file ${call.failure}`, call };
		if (isTemporary(call.failure) && mayWait(cause)) return makePostponed(cause, ids);
		deps.logger.warn({ ...fileIds, failure: read.failure, maxBytes }, 'file not read');
		return MISSED;
	}
	const { bytes, contentType, creatorId } = read.value;
	const readers = await findReaders(deps, source, file, creatorId, fileIds);
	if (readers.kind === 'postponed') return readers;
	if (readers.kind === 'some') return MISSED;
	const upload = await deps.gateway.uploadMedia(poster, {
		bytes,
		contentType,
		fileName: file.name
	});
	if (upload.ok) {
		copies.add(bytes.byteLength);
		return {
			kind: 'uploaded',
			file: {
				contentUri: upload.value,
				fileName: file.name,
				mimetype: contentType,
				size: bytes.byteLength
			}
		};
	}
	const failureIds = makeFailureIds(upload.failure, fileIds);
	if (upload.failure.kind === 'transient') {
		const cause = makeUploadFailure(upload.failure.status);
		if (!isBounded(cause) || mayWait(cause)) return makePostponed(cause, failureIds);
	}
	deps.logger.warn(failureIds, 'file not uploaded');
	return MISSED;
}

// Whether each of the chat's internal users opens the file in Teams. The bridge reads it with the
// account of one of them, and a message may name any file that this account opens, which the others
// may not. Teams shares a file with the chat's members as its sender attaches it: one that the
// message's writer made crosses with no more question. Any other crosses once each of the others'
// accounts opens it too, asked one after the other while the time of the notification lasts. An
// account the bridge cannot ask, as one whose link is broken, opens nothing.
async function findReaders(
	deps: FileRelayDeps,
	{ linkId, accesses, writer, recipients, mayWait, isOutOfTime, ids }: FileSource,
	file: MessageFile,
	creatorId: string | null,
	fileIds: LogIds
): Promise<Readers> {
	if (creatorId !== null && creatorId.toLowerCase() === writer?.teamsUserId.toLowerCase()) {
		return { kind: 'all' };
	}
	for (const { id: readerLinkId } of recipients) {
		if (readerLinkId === linkId) continue;
		const readerIds = { ...fileIds, readerLinkId };
		if (isOutOfTime()) {
			deps.logger.warn({ ...readerIds, reason: 'out of time' }, 'file not shown to some');
			return { kind: 'some' };
		}
		const reader = await askReader(deps, readerLinkId, accesses, file, readerIds);
		if (reader.isOpen) continue;
		const { call } = reader;
		if (call !== null) {
			countRateLimited(deps.metrics, call);
			const cause = { reason: `file's readers ${call.failure}`, call };
			if (isTemporary(call.failure) && mayWait(cause)) return makePostponed(cause, ids);
		}
		deps.logger.warn({ ...readerIds, failure: call?.failure ?? 'ended' }, 'file not shown to some');
		return { kind: 'some' };
	}
	return { kind: 'all' };
}

type ReaderAnswer =
	| { readonly isOpen: true }
	// The call Teams refused, or null for a link that ended meanwhile.
	| { readonly isOpen: false; readonly call: FailedCall | null };

// Whether the account of a link opens the file, as its files access tells it.
async function askReader(
	deps: FileRelayDeps,
	linkId: string,
	accesses: AccessCache,
	file: MessageFile,
	ids: LogIds
): Promise<ReaderAnswer> {
	const fresh = await fetchCachedAccess(deps, linkId, accesses, ids, 'files');
	if (fresh.kind === 'ended') return { isOpen: false, call: null };
	if (fresh.kind === 'failed') {
		return { isOpen: false, call: makeFailedCall('refreshFileAccess', fresh) };
	}
	const found = await deps.adapter.findFile(fresh.access, file);
	return found.ok ? { isOpen: true } : { isOpen: false, call: makeFailedCall('findFile', found) };
}

function makePostponed(
	cause: TemporaryFailure,
	ids: LogIds
): Extract<FileUploads, { readonly kind: 'postponed' }> {
	return { kind: 'postponed', cause, ids };
}
