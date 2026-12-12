import {
	makeFailureIds,
	type FileMessage,
	type HomeserverGateway
} from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import type { LinkAccess, MessageFile } from '../../product/port.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import {
	countRateLimited,
	isTemporary,
	makeFailedCall,
	type MayWait,
	type TemporaryFailure
} from './retry.js';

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
// notification may wait.
export type FileUploads =
	| {
			readonly kind: 'uploaded';
			readonly uploaded: readonly UploadedFile[];
			readonly missed: readonly PendingFile[];
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds };

// The files the ghost uploads, with the files access of the link whose subscription notified the
// message.
export interface FileSource {
	readonly linkId: string;
	readonly accesses: AccessCache;
	readonly ghostUserId: string;
	readonly files: readonly PendingFile[];
	readonly mayWait: MayWait;
	readonly ids: LogIds;
}

// The image types a file crosses as an image of, which Twake Chat shows in the room, as it showed a
// PNG in the trial of 2026-12-12; a file of any other type, an SVG or a HEIC image included,
// crosses as a file (decisions, 2026-12-12).
const IMAGE_FILE_TYPES: ReadonlySet<string> = new Set([
	'image/png',
	'image/jpeg',
	'image/gif',
	'image/webp'
]);

export function isShownAsImage(file: FileMessage): boolean {
	return IMAGE_FILE_TYPES.has(file.mimetype);
}

type FileUpload =
	| { readonly kind: 'uploaded'; readonly file: FileMessage }
	| { readonly kind: 'missed' }
	| Extract<FileUploads, { readonly kind: 'postponed' }>;

const MISSED: FileUpload = { kind: 'missed' };

// Reads each file with the link's files access, which a refresh asks for apart (decisions,
// 2026-12-12), and uploads it as the ghost, under its name. A file Teams will not serve, as in a
// tenant whose tenant admin did not consent to the files access or past the size an adapter
// reads, or whose upload the homeserver refuses for good, is missed. A failure that may pass later
// postpones the message while its notification may wait, and misses the file past its bounds, so
// that the rest of the message crosses.
export async function uploadFiles(deps: FileRelayDeps, source: FileSource): Promise<FileUploads> {
	const { files, ids } = source;
	if (files.length === 0) return { kind: 'uploaded', uploaded: [], missed: [] };
	const fresh = await fetchCachedAccess(deps, source.linkId, source.accesses, ids, 'files');
	if (fresh.kind !== 'fresh') {
		if (fresh.kind === 'failed') {
			const call = makeFailedCall('refreshFileAccess', fresh);
			if (isTemporary(call.failure) && source.mayWait(call)) {
				return makePostponed({ reason: `file access ${call.failure}`, call }, ids);
			}
			deps.logger.warn({ ...ids, failure: call.failure }, 'files not read');
		}
		return { kind: 'uploaded', uploaded: [], missed: files };
	}
	const uploaded: UploadedFile[] = [];
	const missed: PendingFile[] = [];
	for (const pending of files) {
		const upload = await uploadFile(deps, source, fresh.access, pending);
		if (upload.kind === 'postponed') return upload;
		if (upload.kind === 'missed') missed.push(pending);
		else uploaded.push({ ...pending, upload: upload.file });
	}
	return { kind: 'uploaded', uploaded, missed };
}

async function uploadFile(
	deps: FileRelayDeps,
	{ ghostUserId, mayWait, ids }: FileSource,
	access: LinkAccess,
	{ index, file }: PendingFile
): Promise<FileUpload> {
	const fileIds = { ...ids, file: index };
	const read = await deps.adapter.readFile(access, file);
	if (!read.ok) {
		const call = makeFailedCall('readFile', read);
		countRateLimited(deps.metrics, call);
		if (isTemporary(call.failure) && mayWait(call)) {
			return makePostponed({ reason: `file ${call.failure}`, call }, ids);
		}
		deps.logger.warn({ ...fileIds, failure: read.failure }, 'file not read');
		return MISSED;
	}
	const { bytes, contentType } = read.value;
	const upload = await deps.gateway.uploadMedia(ghostUserId, {
		bytes,
		contentType,
		fileName: file.name
	});
	if (upload.ok) {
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
		return makePostponed({ reason: 'upload failed', call: null }, failureIds);
	}
	deps.logger.warn(failureIds, 'file not uploaded');
	return MISSED;
}

function makePostponed(
	cause: TemporaryFailure,
	ids: LogIds
): Extract<FileUploads, { readonly kind: 'postponed' }> {
	return { kind: 'postponed', cause, ids };
}
