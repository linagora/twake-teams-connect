import { createHash } from 'node:crypto';

import { makeFailureIds, type HomeserverGateway } from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import type { AdapterFailure, ChatMember, ImageContent } from '../../product/port.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import type { GhostDirectory, GhostPhoto } from './ghosts.js';
import { countRateLimited, makeFailedCall } from './retry.js';

export interface GhostPhotoDeps extends LinkAccessDeps {
	readonly gateway: HomeserverGateway;
	readonly ghosts: GhostDirectory;
}

// The link whose photo access reads the photos, the one a worker acts through, with the tenant of
// its account and the accesses its pass refreshed.
export interface PhotoSource {
	readonly linkId: string;
	readonly tenantId: string;
	readonly accesses: AccessCache;
	readonly ids: LogIds;
}

// What Teams served of a Teams user's photo: its bytes, none to show, or nothing known, as when the
// read may pass later.
type PhotoAnswer =
	| { readonly kind: 'read'; readonly content: ImageContent }
	| { readonly kind: 'none' }
	| { readonly kind: 'unknown' };

const NONE: PhotoAnswer = { kind: 'none' };
const UNKNOWN: PhotoAnswer = { kind: 'unknown' };
const NO_PHOTO: GhostPhoto = { kind: 'none' };

// Each Teams user's ghost shows their profile photo in the portal room, as the avatar of its member
// event there (#168): the bridge reads the photo with the link's photo access, which a refresh asks
// for apart (decisions, 2026-12-14), and the ghost uploads it; a photo Teams no longer serves takes
// the avatar away. A link reads the photos of its own tenant's Teams users only: what Graph answers
// for one of another tenant no run checked. A photo only shows who writes: a failure to show one
// holds nothing back, and the ghost keeps the letter placeholder.
export async function showGhostPhotos(
	deps: GhostPhotoDeps,
	source: PhotoSource,
	roomId: string,
	members: readonly ChatMember[]
): Promise<void> {
	const roomIds = { ...source.ids, roomId };
	const readable = members.filter(
		({ tenantId }) => tenantId.toLowerCase() === source.tenantId.toLowerCase()
	);
	for (const member of readable) {
		const ghostUserId = deps.ghosts.makeGhostUserId(member.teamsUserId);
		const photo = deps.ghosts.isPhotoDue(ghostUserId)
			? await readGhostPhoto(deps, source, member, ghostUserId)
			: deps.ghosts.findPhoto(ghostUserId);
		if (photo === null) continue;
		const shown = await deps.ghosts.ensureRoomAvatar(ghostUserId, roomId, toAvatarUrl(photo));
		if (!shown.ok) {
			deps.logger.warn(makeFailureIds(shown.failure, roomIds), 'ghost photo not shown');
		}
	}
}

// A 1:1's portal room takes, as its own avatar, the photo its ghost shows, which showGhostPhotos
// read, or none; the room list and the room's header show a room's avatar (decisions, 2026-12-14).
export async function showPortalRoomPhoto(
	deps: GhostPhotoDeps,
	roomIds: LogIds & { readonly roomId: string },
	ghostUserId: string
): Promise<void> {
	const photo = deps.ghosts.findPhoto(ghostUserId);
	if (photo === null) return;
	const shown = await deps.ghosts.ensurePortalRoomAvatar(
		ghostUserId,
		roomIds.roomId,
		toAvatarUrl(photo)
	);
	if (!shown.ok) {
		deps.logger.warn(makeFailureIds(shown.failure, roomIds), 'portal room photo not shown');
	}
}

function toAvatarUrl(photo: GhostPhoto): string | null {
	return photo.kind === 'shown' ? photo.contentUri : null;
}

// Reads the Teams user's photo again: the ghost uploads it only when its bytes changed. An answer
// that tells nothing keeps the photo read before, if any; an upload the homeserver refuses for
// good, which it would refuse with each message, counts as no photo until the next read.
async function readGhostPhoto(
	deps: GhostPhotoDeps,
	source: PhotoSource,
	member: ChatMember,
	ghostUserId: string
): Promise<GhostPhoto | null> {
	const known = deps.ghosts.findPhoto(ghostUserId);
	const answer = await fetchUserPhoto(deps, source, member);
	if (answer.kind === 'unknown') return known;
	if (answer.kind === 'none') return deps.ghosts.rememberPhoto(ghostUserId, NO_PHOTO);
	const digest = createHash('sha256').update(answer.content.bytes).digest('base64url');
	if (known?.kind === 'shown' && known.digest === digest) {
		return deps.ghosts.rememberPhoto(ghostUserId, known);
	}
	const uploaded = await deps.gateway.uploadMedia(
		{ kind: 'ghost', userId: ghostUserId },
		{
			bytes: answer.content.bytes,
			contentType: answer.content.contentType,
			fileName: 'photo'
		}
	);
	if (!uploaded.ok) {
		deps.logger.warn(makeFailureIds(uploaded.failure, source.ids), 'ghost photo not uploaded');
		return uploaded.failure.kind === 'permanent'
			? deps.ghosts.rememberPhoto(ghostUserId, NO_PHOTO)
			: known;
	}
	return deps.ghosts.rememberPhoto(ghostUserId, {
		kind: 'shown',
		contentUri: uploaded.value,
		digest
	});
}

async function fetchUserPhoto(
	deps: GhostPhotoDeps,
	source: PhotoSource,
	member: ChatMember
): Promise<PhotoAnswer> {
	const fresh = await fetchCachedAccess(deps, source.linkId, source.accesses, source.ids, 'photos');
	if (fresh.kind !== 'fresh')
		return fresh.kind === 'failed' ? toPhotoAnswer(fresh.failure) : UNKNOWN;
	const read = await deps.adapter.readUserPhoto(fresh.access, member);
	if (read.ok) return { kind: 'read', content: read.value };
	countRateLimited(deps.metrics, makeFailedCall('readUserPhoto', read));
	return toPhotoAnswer(read.failure);
}

// Teams serves no photo to show when its tenant admin did not consent to the photo access, the
// Teams user has none, or the link's account may not read it. A link that broke, or a failure that
// may pass later, says nothing of the photo.
function toPhotoAnswer(failure: AdapterFailure): PhotoAnswer {
	return failure === 'UNSUPPORTED' || failure === 'NOT_FOUND' || failure === 'REFUSED'
		? NONE
		: UNKNOWN;
}
