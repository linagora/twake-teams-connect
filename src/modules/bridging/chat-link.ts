import { asc, eq } from 'drizzle-orm';

import type { LogIds } from '../../infra/errors.js';
import {
	isSameTeamsUser,
	type AdapterFailure,
	type ChatMembers,
	type LinkAccess
} from '../../product/port.js';
import { fetchCachedAccess, type AccessCache, type LinkAccessDeps } from '../link/access.js';
import { links } from '../link/schema.js';
import { fetchMembersAndSavePeopleSeen } from '../people-seen/people.js';
import type { ChatLinkMemory } from './chat-link-memory.js';
import { countRateLimited, isTemporary, makeFailedCall, type TemporaryFailure } from './retry.js';

// What a search for a link in a chat needs besides the links' accesses: the memory of the link that
// last reached each chat for each user, which the workers that search share.
export interface ChatLinkDeps extends LinkAccessDeps {
	readonly chatLinks: ChatLinkMemory;
}

// What the search for an internal user's link in a chat found: the link, with its access and the
// chat's members as its account lists them; or that it may find one later, or not one at all, as
// every link of the user is broken, or none reaches the chat. A search that found none is
// inconclusive when a link failed in a way that tells nothing of the chat, as when the bridge's own
// credentials are rejected.
export type LinkInChat =
	| {
			readonly kind: 'found';
			readonly linkId: string;
			readonly access: LinkAccess;
			readonly chat: ChatMembers;
			readonly ids: LogIds;
	  }
	| { readonly kind: 'postponed'; readonly cause: TemporaryFailure; readonly ids: LogIds }
	| { readonly kind: 'link_broken' }
	| { readonly kind: 'absent'; readonly isInconclusive: boolean };

// A link of the user reaches the chat when Teams lists its account among the chat's members. The
// links are tried oldest first, the one that last reached the chat for the user before them
// (ChatLinkMemory): the memory orders the search and proves nothing, so that the chat's members are
// read, before each message, through the link that serves. One whose refresh or listing failed in a
// way that may pass later postpones the search, unless another reaches the chat, with the cause of
// the oldest such link, whatever the order of the search; one Teams refused, or that does not see
// the chat, is passed over. A throttled call counts when it happens, whatever comes of the search.
// A broken link is passed over too, but no retry mends it: when no link reached the chat, the user
// learns that a relink may.
// A failure whose outcome Teams left open, or that the bridge's own credentials caused, is passed
// over as well, but it proves nothing of the chat, which the search says. A review that a refused
// read asked for takes a refusal of the listing for no more: the refusal it follows proves nothing
// of the chat either. A listing without the account says that it is not in the chat, as Graph
// served one to the account removed from it, and so does a chat Teams does not find, as it answered
// an account that never was in it (docs/microsoft-events.md).
//
// The link found is remembered only when each link tried before it said that it does not see the
// chat, as one that ended did, in its way: where two links of the user reach the chat, the oldest
// serves it, so that its messages go on under one Teams account, and a link found after one that
// was throttled, broken or unanswered must not make its account stick. A link found through the
// memory stays remembered. A remembered link that said it does not see the chat, or that ended, goes
// unless the link found takes its place. A user with one link has none to choose between, and none
// is kept for them.
export async function findLinkInChat(
	deps: ChatLinkDeps,
	matrixUserId: string,
	teamsChatId: string,
	accesses: AccessCache,
	ids: LogIds,
	{ isRefusalEvidence = true }: { readonly isRefusalEvidence?: boolean } = {}
): Promise<LinkInChat> {
	const userLinks = await deps.database.db
		.select({ id: links.id })
		.from(links)
		.where(eq(links.matrixUserId, matrixUserId))
		.orderBy(asc(links.linkedAt));
	const hasSeveralLinks = userLinks.length > 1;
	const rememberedId = hasSeveralLinks ? deps.chatLinks.find(matrixUserId, teamsChatId) : null;
	// A link that ended is no longer one of the user's: its entry orders nothing.
	if (rememberedId !== null && !userLinks.some(({ id }) => id === rememberedId)) {
		deps.chatLinks.forget(matrixUserId, teamsChatId);
	}
	// Kept by link, so that a search which tried the links in another order than the oldest first
	// postpones with the cause of the oldest, as it did before the memory.
	const postponed = new Map<string, { readonly cause: TemporaryFailure; readonly ids: LogIds }>();
	// The links that said that they do not see the chat, or ended; and whether one that failed in a
	// way that tells nothing of the chat was tried.
	const absent = new Set<string>();
	let isUncertain = false;
	let hasBrokenLink = false;
	let isInconclusive = false;
	const updateMemory = (foundId: string | null): void => {
		if (!hasSeveralLinks) return;
		if (foundId !== null && !isUncertain) {
			deps.chatLinks.remember(matrixUserId, teamsChatId, foundId);
		} else if (rememberedId !== null && absent.has(rememberedId)) {
			deps.chatLinks.forget(matrixUserId, teamsChatId);
		}
	};
	for (const link of putFirst(userLinks, rememberedId)) {
		const linkIds = { ...ids, linkId: link.id };
		const fresh = await fetchCachedAccess(deps, link.id, accesses, linkIds);
		if (fresh.kind === 'ended') {
			absent.add(link.id);
			continue;
		}
		if (fresh.kind === 'failed') {
			const call = makeFailedCall('refreshAccess', fresh);
			if (isTemporary(call.failure)) {
				const cause = { reason: `refresh ${call.failure}`, call };
				postponed.set(link.id, { cause, ids: linkIds });
			}
			hasBrokenLink ||= call.failure === 'SIGN_IN_REQUIRED';
			isInconclusive ||= isFailureOfNoEvidence(call.failure);
			isUncertain = true;
			continue;
		}
		const listed = await fetchMembersAndSavePeopleSeen(deps, link.id, fresh.access, teamsChatId);
		if (!listed.ok) {
			const call = makeFailedCall('listMembers', listed);
			countRateLimited(deps.metrics, call);
			if (isTemporary(call.failure)) {
				const cause = { reason: `members ${call.failure}`, call };
				postponed.set(link.id, { cause, ids: linkIds });
			}
			hasBrokenLink ||= call.failure === 'SIGN_IN_REQUIRED';
			isInconclusive ||=
				isFailureOfNoEvidence(call.failure) || (!isRefusalEvidence && call.failure === 'REFUSED');
			if (isFailureOfAbsence(call.failure, isRefusalEvidence)) absent.add(link.id);
			else isUncertain = true;
			continue;
		}
		if (!listed.value.members.some((member) => isSameTeamsUser(member, fresh.access))) {
			absent.add(link.id);
			continue;
		}
		updateMemory(link.id);
		return {
			kind: 'found',
			linkId: link.id,
			access: fresh.access,
			chat: listed.value,
			ids: linkIds
		};
	}
	updateMemory(null);
	for (const link of userLinks) {
		const oldest = postponed.get(link.id);
		if (oldest !== undefined) return { kind: 'postponed', ...oldest };
	}
	return hasBrokenLink ? { kind: 'link_broken' } : { kind: 'absent', isInconclusive };
}

// The links as they are tried: the one that is given first, if it is among them, then the others in
// their order.
function putFirst(
	userLinks: readonly { readonly id: string }[],
	firstId: string | null
): readonly { readonly id: string }[] {
	const first = userLinks.find(({ id }) => id === firstId);
	return first === undefined ? userLinks : [first, ...userLinks.filter((link) => link !== first)];
}

// A failure that tells nothing of whether the account is in the chat: the outcome is unknown, the
// bridge's own credentials were rejected, or a quota stopped the call. A refusal, a chat Teams does
// not find, and a chat that does not list the account, say that the link does not read the chat.
function isFailureOfNoEvidence(failure: AdapterFailure): boolean {
	return failure === 'UNKNOWN' || failure === 'CREDENTIALS_REJECTED' || failure === 'QUOTA_REACHED';
}

// A failure of the listing that says that the link does not read the chat: Teams does not find it,
// or refused it, which a review that a refused read asked for takes for no more.
function isFailureOfAbsence(failure: AdapterFailure, isRefusalEvidence: boolean): boolean {
	return failure === 'NOT_FOUND' || (failure === 'REFUSED' && isRefusalEvidence);
}
