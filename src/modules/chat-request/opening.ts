import type { HomeserverFailure } from '../../homeserver/gateway.js';
import type { LogIds } from '../../infra/errors.js';
import {
	isSameTeamsUser,
	type LinkAccess,
	type ResolvedIdentity,
	type TeamsAdapter
} from '../../product/port.js';
import { withChatLock } from '../bridging/chat-lock.js';
import { showGhostPhotos, showPortalRoomPhoto } from '../bridging/ghost-photos.js';
import {
	ensurePortalRoom,
	inviteUserBack,
	saveHistoryImported,
	type PortalRoomDeps,
	type PortalRoomStep,
	type RoomLink
} from '../bridging/portal-room.js';
import { countRateLimited, makeFailedCall, type FailedCall } from '../bridging/retry.js';
import { isEditAccessGiven, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { fetchMembersAndSavePeopleSeen } from '../people-seen/people.js';

export interface OneOnOneOpeningDeps extends LinkAccessDeps, PortalRoomDeps {}

// Whom a 1:1 is to open with, and the link it goes through, with its access.
export interface OneOnOneRequest {
	readonly linkId: string;
	readonly link: RoomLink;
	readonly access: LinkAccess;
	readonly accesses: AccessCache;
	readonly person: ResolvedIdentity;
}

// The 1:1 is open with its portal room; or the call to Teams or the step of the room that stopped it.
export type OneOnOneOpening =
	| { readonly kind: 'opened'; readonly roomId: string }
	| {
			readonly kind: 'callFailed';
			readonly step: 'create' | 'members';
			readonly call: FailedCall;
	  }
	| { readonly kind: 'noOtherMember' }
	// The bridge found the portal room encrypted, which it relays no more (#12).
	| { readonly kind: 'encrypted'; readonly roomId: string }
	| {
			readonly kind: 'roomFailed';
			readonly step: PortalRoomStep;
			readonly failure: HomeserverFailure;
	  };

// Opens a link's 1:1 with a person, or finds the one Teams holds, since creating a 1:1 again gives
// the same chat, and its portal room, which the other member's ghost creates, as for a message they
// write first. Create chat names only the chat: its members tell who the other member is.
//
// The internal user opens the chat and writes first: the room imports no history, which would come
// after their messages, and the rest of a history still to come stops (#98). The room opens with its
// opening notice, as any portal room does.
export async function openOneOnOne(
	deps: OneOnOneOpeningDeps,
	{ linkId, link, access, accesses, person }: OneOnOneRequest,
	ids: LogIds
): Promise<OneOnOneOpening> {
	const failCall = (
		operation: keyof TeamsAdapter,
		step: 'create' | 'members',
		failed: Parameters<typeof makeFailedCall>[1]
	): OneOnOneOpening => {
		const call = makeFailedCall(operation, failed);
		countRateLimited(deps.metrics, call);
		return { kind: 'callFailed', step, call };
	};
	const accountType = link.kind === 'guest' ? 'Guest' : 'Member';
	const opened = await deps.adapter.createChat(access, accountType, person);
	if (!opened.ok) return failCall('createChat', 'create', opened);
	const { chatId } = opened.value;
	const listed = await fetchMembersAndSavePeopleSeen(deps, linkId, access, chatId);
	if (!listed.ok) return failCall('listMembers', 'members', listed);
	const otherMember = listed.value.members.find((member) => !isSameTeamsUser(member, access));
	if (otherMember === undefined) return { kind: 'noOtherMember' };
	const room = await withChatLock(deps.database, chatId, async () => {
		const invitedBack = await inviteUserBack(deps, chatId, otherMember, link.matrixUserId);
		if (!invitedBack.ok) return invitedBack;
		const ensured = await ensurePortalRoom(
			deps,
			chatId,
			otherMember,
			link,
			{
				historyState: 'imported',
				sentAt: null,
				editsCross: () => isEditAccessGiven(deps, linkId, accesses, ids)
			},
			ids
		);
		if (!ensured.ok) return ensured;
		await saveHistoryImported(deps.database.db, chatId);
		// The ghost shows its Teams user's photo before they write (#168).
		const source = { linkId, tenantId: access.tenantId, accesses, ids };
		await showGhostPhotos(deps, source, ensured.roomId, [otherMember]);
		await showPortalRoomPhoto(deps, { ...ids, roomId: ensured.roomId }, ensured.ghost.userId);
		return ensured;
	});
	if (room.ok) return { kind: 'opened', roomId: room.roomId };
	return room.step === 'encrypted'
		? { kind: 'encrypted', roomId: room.roomId }
		: { kind: 'roomFailed', step: room.step, failure: room.failure };
}
