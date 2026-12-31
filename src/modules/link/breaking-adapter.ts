import { and, eq } from 'drizzle-orm';

import type { AdapterResult, LinkAccess, TeamsAdapter } from '../../product/port.js';
import type { LinkBreakReason } from '../../notices.js';
import { breakLink, type LinkBreakDeps } from './breaks.js';
import { links } from './schema.js';

// The TeamsAdapter the workers share: a call Microsoft answers SIGN_IN_REQUIRED, refusing the
// access token a refresh of the link gave, breaks the link of its account, whichever worker made
// it, since only the link's user can mend it, by signing in again. The bridge's own credentials
// are not in question: it sends them to the token endpoint only, never to Graph. Each operation
// is listed, so that one the port gains does not compile until it says whether its refusal breaks
// the link; those that take no access token pass through.
//
// A call that Teams forbids says little by itself: the account may be out of one chat, write in a
// message that is not its own, or be past a quota of subscriptions. An account that Teams forbids
// its list of chats too is refused everything, as one without a Teams licence is: its link breaks,
// and the call answers SIGN_IN_REQUIRED, which each caller treats as a broken link's, so that no
// portal room closes and no message is lost for a refusal that says nothing of the chat. Files,
// profile photos and the account's address are not Teams' to refuse.
//
// Teams does not refuse an account without a licence every call at once: eight minutes after the
// licence was taken back, Teams still listed that account's chats and gave their messages, and
// refused its subscription alone, in words that name the licence (run of T11, 2026-12-30). Those
// words are enough by themselves, but in a call that names someone else, whose licence they may be
// about.
const NAMES_SOMEONE_ELSE: ReadonlySet<keyof TeamsAdapter> = new Set([
	'createChat',
	'createGroupChat',
	'addMember',
	'removeMember'
]);

export function makeLinkBreakingAdapter(adapter: TeamsAdapter, deps: LinkBreakDeps): TeamsAdapter {
	const breakLinkIfSignInRequired = async <T>(
		access: LinkAccess,
		operation: keyof TeamsAdapter,
		call: Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> => {
		const result = await call;
		if (!result.ok && result.failure === 'SIGN_IN_REQUIRED') {
			await breakAccountLink(deps, access, operation, result.failure);
		}
		return result;
	};
	const isRefusedEveryChat = async (access: LinkAccess): Promise<boolean> => {
		const listed = await adapter.listChatsSince(access, new Date());
		return !listed.ok && listed.isForbidden === true;
	};
	const breakLinkIfRefused = async <T>(
		access: LinkAccess,
		operation: keyof TeamsAdapter,
		call: Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> => {
		const result = await breakLinkIfSignInRequired(access, operation, call);
		if (result.ok || result.isForbidden !== true) return result;
		const isAccountsLicence = result.namesLicence === true && !NAMES_SOMEONE_ELSE.has(operation);
		if (!isAccountsLicence && !(await isRefusedEveryChat(access))) return result;
		await breakAccountLink(deps, access, operation, 'ACCOUNT_REFUSED');
		return { ok: false, failure: 'SIGN_IN_REQUIRED' };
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
			breakLinkIfRefused(access, 'createChat', adapter.createChat(access, ...rest)),
		createGroupChat: (access, ...rest) =>
			breakLinkIfRefused(access, 'createGroupChat', adapter.createGroupChat(access, ...rest)),
		addMember: (access, ...rest) =>
			breakLinkIfRefused(access, 'addMember', adapter.addMember(access, ...rest)),
		removeMember: (access, ...rest) =>
			breakLinkIfRefused(access, 'removeMember', adapter.removeMember(access, ...rest)),
		sendMessage: (access, ...rest) =>
			breakLinkIfRefused(access, 'sendMessage', adapter.sendMessage(access, ...rest)),
		sendImage: (access, ...rest) =>
			breakLinkIfRefused(access, 'sendImage', adapter.sendImage(access, ...rest)),
		sendFileUrl: (access, ...rest) =>
			breakLinkIfRefused(access, 'sendFileUrl', adapter.sendFileUrl(access, ...rest)),
		sendReply: (access, ...rest) =>
			breakLinkIfRefused(access, 'sendReply', adapter.sendReply(access, ...rest)),
		setReaction: (access, ...rest) =>
			breakLinkIfRefused(access, 'setReaction', adapter.setReaction(access, ...rest)),
		unsetReaction: (access, ...rest) =>
			breakLinkIfRefused(access, 'unsetReaction', adapter.unsetReaction(access, ...rest)),
		editMessage: (access, ...rest) =>
			breakLinkIfRefused(access, 'editMessage', adapter.editMessage(access, ...rest)),
		deleteMessage: (access, ...rest) =>
			breakLinkIfRefused(access, 'deleteMessage', adapter.deleteMessage(access, ...rest)),
		createSubscription: (access, ...rest) =>
			breakLinkIfRefused(access, 'createSubscription', adapter.createSubscription(access, ...rest)),
		renewSubscription: (access, ...rest) =>
			breakLinkIfRefused(access, 'renewSubscription', adapter.renewSubscription(access, ...rest)),
		deleteSubscription: (access, ...rest) =>
			breakLinkIfRefused(access, 'deleteSubscription', adapter.deleteSubscription(access, ...rest)),
		readMessage: (access, ...rest) =>
			breakLinkIfRefused(access, 'readMessage', adapter.readMessage(access, ...rest)),
		readImage: (access, ...rest) =>
			breakLinkIfRefused(access, 'readImage', adapter.readImage(access, ...rest)),
		readFile: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readFile', adapter.readFile(access, ...rest)),
		findFile: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'findFile', adapter.findFile(access, ...rest)),
		readUserPhoto: (access, ...rest) =>
			breakLinkIfSignInRequired(access, 'readUserPhoto', adapter.readUserPhoto(access, ...rest)),
		readAccountEmail: (access) =>
			breakLinkIfSignInRequired(access, 'readAccountEmail', adapter.readAccountEmail(access)),
		listMembers: (access, ...rest) =>
			breakLinkIfRefused(access, 'listMembers', adapter.listMembers(access, ...rest)),
		listChatsSince: (access, ...rest) =>
			breakLinkIfRefused(access, 'listChatsSince', adapter.listChatsSince(access, ...rest)),
		listMessagesModified: (access, ...rest) =>
			breakLinkIfRefused(
				access,
				'listMessagesModified',
				adapter.listMessagesModified(access, ...rest)
			),
		listRecentMessages: (access, ...rest) =>
			breakLinkIfRefused(access, 'listRecentMessages', adapter.listRecentMessages(access, ...rest)),
		isHealthy: () => adapter.isHealthy()
	};
}

// A tenant has one link per Teams account. The caller learns nothing from it: a link that ended,
// or that another call broke first, is left as it is, and a failure of the database throws to the
// worker that made the call.
async function breakAccountLink(
	deps: LinkBreakDeps,
	access: LinkAccess,
	operation: keyof TeamsAdapter,
	reason: LinkBreakReason
): Promise<void> {
	const [link] = await deps.database.db
		.select()
		.from(links)
		.where(and(eq(links.tenantId, access.tenantId), eq(links.teamsUserId, access.teamsUserId)));
	if (link === undefined) return;
	await breakLink(deps, link, { linkId: link.id, operation }, reason);
}
