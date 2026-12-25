import { and, eq } from 'drizzle-orm';

import type { AdapterResult, LinkAccess, TeamsAdapter } from '../../product/port.js';
import { breakLink, type LinkBreakDeps } from './breaks.js';
import { links } from './schema.js';

// The TeamsAdapter the workers share: a call Microsoft answers SIGN_IN_REQUIRED, refusing the
// access token a refresh of the link gave, breaks the link of its account, whichever worker made
// it, since only the link's user can mend it, by signing in again. The bridge's own credentials
// are not in question: it sends them to the token endpoint only, never to Graph. Each operation
// is listed, so that one the port gains does not compile until it says whether its refusal breaks
// the link; those that take no access token pass through.
export function makeLinkBreakingAdapter(adapter: TeamsAdapter, deps: LinkBreakDeps): TeamsAdapter {
	const breakLinkIfSignInRequired = async <T>(
		access: LinkAccess,
		operation: keyof TeamsAdapter,
		call: Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> => {
		const result = await call;
		if (!result.ok && result.failure === 'SIGN_IN_REQUIRED') {
			await breakAccountLink(deps, access, operation);
		}
		return result;
	};
	return {
		makeAuthorizeUrl: (request) => adapter.makeAuthorizeUrl(request),
		connect: (signIn) => adapter.connect(signIn),
		// A refused refresh breaks the link where the bridge refreshes it (access.ts).
		refreshAccess: (link, refreshToken) => adapter.refreshAccess(link, refreshToken),
		refreshFileAccess: (link, refreshToken) => adapter.refreshFileAccess(link, refreshToken),
		refreshPhotoAccess: (link, refreshToken) => adapter.refreshPhotoAccess(link, refreshToken),
		refreshEditAccess: (link, refreshToken) => adapter.refreshEditAccess(link, refreshToken),
		listCapabilities: (link) => adapter.listCapabilities(link),
		resolveIdentity: (link, email) => adapter.resolveIdentity(link, email),
		createChat: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'createChat', adapter.createChat(access, ...rest)),
		createGroupChat: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'createGroupChat',
				adapter.createGroupChat(access, ...rest)
			),
		addMember: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'addMember', adapter.addMember(access, ...rest)),
		removeMember: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'removeMember', adapter.removeMember(access, ...rest)),
		sendMessage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'sendMessage', adapter.sendMessage(access, ...rest)),
		sendImage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'sendImage', adapter.sendImage(access, ...rest)),
		sendFileUrl: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'sendFileUrl', adapter.sendFileUrl(access, ...rest)),
		sendReply: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'sendReply', adapter.sendReply(access, ...rest)),
		setReaction: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'setReaction', adapter.setReaction(access, ...rest)),
		unsetReaction: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'unsetReaction', adapter.unsetReaction(access, ...rest)),
		editMessage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'editMessage', adapter.editMessage(access, ...rest)),
		deleteMessage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'deleteMessage', adapter.deleteMessage(access, ...rest)),
		createSubscription: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'createSubscription',
				adapter.createSubscription(access, ...rest)
			),
		renewSubscription: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'renewSubscription',
				adapter.renewSubscription(access, ...rest)
			),
		deleteSubscription: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'deleteSubscription',
				adapter.deleteSubscription(access, ...rest)
			),
		readMessage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readMessage', adapter.readMessage(access, ...rest)),
		readImage: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readImage', adapter.readImage(access, ...rest)),
		readFile: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readFile', adapter.readFile(access, ...rest)),
		readUserPhoto: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readUserPhoto', adapter.readUserPhoto(access, ...rest)),
		listMembers: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'listMembers', adapter.listMembers(access, ...rest)),
		listChatsSince: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'listChatsSince', adapter.listChatsSince(access, ...rest)),
		listMessagesModified: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'listMessagesModified',
				adapter.listMessagesModified(access, ...rest)
			),
		listRecentMessages: (access, ...rest) =>
			breakLinkIfSignInRequired(
				access,
				'listRecentMessages',
				adapter.listRecentMessages(access, ...rest)
			),
		isHealthy: () => adapter.isHealthy()
	};
}

// A tenant has one link per Teams account. The caller learns nothing from it: a link that ended,
// or that another call broke first, is left as it is, and a failure of the database throws to the
// worker that made the call.
async function breakAccountLink(
	deps: LinkBreakDeps,
	access: LinkAccess,
	operation: keyof TeamsAdapter
): Promise<void> {
	const [link] = await deps.database.db
		.select()
		.from(links)
		.where(and(eq(links.tenantId, access.tenantId), eq(links.teamsUserId, access.teamsUserId)));
	if (link === undefined) return;
	await breakLink(deps, link, { linkId: link.id, operation }, 'SIGN_IN_REQUIRED');
}
