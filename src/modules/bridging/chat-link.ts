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
import { countRateLimited, isTemporary, makeFailedCall, type TemporaryFailure } from './retry.js';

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
// links are tried oldest first. One whose refresh or listing failed in a way that may pass later
// postpones the search, unless another reaches the chat; one Teams refused, or that does not see
// the chat, is passed over. A throttled call counts when it happens, whatever comes of the search.
// A broken link is passed over too, but no retry mends it: when no link reached the chat, the user
// learns that a relink may.
// A failure whose outcome Teams left open, or that the bridge's own credentials caused, is passed
// over as well, but it proves nothing of the chat, which the search says. A review that a refused
// read asked for takes a refusal of the listing for no more: the refusal it follows proves nothing
// of the chat either. A listing without the account says that it is not in the chat, as Graph
// served one to the account removed from it, and so does a chat Teams does not find, as it answered
// an account that never was in it (docs/microsoft-events.md).
export async function findLinkInChat(
	deps: LinkAccessDeps,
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
	let postponed: { readonly cause: TemporaryFailure; readonly ids: LogIds } | null = null;
	let hasBrokenLink = false;
	let isInconclusive = false;
	for (const link of userLinks) {
		const linkIds = { ...ids, linkId: link.id };
		const fresh = await fetchCachedAccess(deps, link.id, accesses, linkIds);
		if (fresh.kind === 'ended') continue;
		if (fresh.kind === 'failed') {
			const call = makeFailedCall('refreshAccess', fresh);
			if (isTemporary(call.failure)) {
				postponed ??= { cause: { reason: `refresh ${call.failure}`, call }, ids: linkIds };
			}
			hasBrokenLink ||= call.failure === 'SIGN_IN_REQUIRED';
			isInconclusive ||= isFailureOfNoEvidence(call.failure);
			continue;
		}
		const listed = await fetchMembersAndSavePeopleSeen(deps, link.id, fresh.access, teamsChatId);
		if (!listed.ok) {
			const call = makeFailedCall('listMembers', listed);
			countRateLimited(deps.metrics, call);
			if (isTemporary(call.failure)) {
				postponed ??= { cause: { reason: `members ${call.failure}`, call }, ids: linkIds };
			}
			hasBrokenLink ||= call.failure === 'SIGN_IN_REQUIRED';
			isInconclusive ||=
				isFailureOfNoEvidence(call.failure) || (!isRefusalEvidence && call.failure === 'REFUSED');
			continue;
		}
		if (!listed.value.members.some((member) => isSameTeamsUser(member, fresh.access))) continue;
		return {
			kind: 'found',
			linkId: link.id,
			access: fresh.access,
			chat: listed.value,
			ids: linkIds
		};
	}
	if (postponed !== null) return { kind: 'postponed', ...postponed };
	return hasBrokenLink ? { kind: 'link_broken' } : { kind: 'absent', isInconclusive };
}

// A failure that tells nothing of whether the account is in the chat: the outcome is unknown, the
// bridge's own credentials were rejected, or a quota stopped the call. A refusal, a chat Teams does
// not find, and a chat that does not list the account, say that the link does not read the chat.
function isFailureOfNoEvidence(failure: AdapterFailure): boolean {
	return failure === 'UNKNOWN' || failure === 'CREDENTIALS_REJECTED' || failure === 'QUOTA_REACHED';
}
