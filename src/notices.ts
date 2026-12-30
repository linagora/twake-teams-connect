import { z } from 'zod';

import { CATALOGUES, type AddTexts, type EndedLinks, type LinkingTexts } from './i18n/catalogue.js';
import { FORMATS, type Formats } from './i18n/formats.js';
import type { Language } from './i18n/languages.js';

// What the bridge writes in Matrix, and how each kind reads: in the language of the catalogue it is
// given, which the caller picks by the notice's audience, a person's own or the bridge's for a whole
// room (docs/languages.md). Command names stay short English words.

export const COMMAND_NAMES = ['link', 'unlink', 'status', 'chat', 'add', 'help'] as const;

export type CommandName = (typeof COMMAND_NAMES)[number];

// How long the question of the add command waits for its number, which its text tells, in minutes
// (docs/decisions.md, 2026-12-26, #436).
export const ADD_QUESTION_MINUTES = 15;

// A link acts through a guest account in a partner tenant, or through a licensed account.
export const LINK_KINDS = ['guest', 'licensed'] as const;

export type LinkKind = (typeof LINK_KINDS)[number];

// What breaks a link: Microsoft refuses its refresh until its user signs in again, Teams refuses to
// create its subscription past a quota of subscriptions, or Teams refuses its account every chat, as
// it is taken to refuse one without a Teams licence.
export const LINK_BREAK_REASONS = ['SIGN_IN_REQUIRED', 'QUOTA_REACHED', 'ACCOUNT_REFUSED'] as const;

export type LinkBreakReason = (typeof LINK_BREAK_REASONS)[number];

// Why no link reads the chat of a portal room that closes: the links of its internal users ended, or
// their links stand and Teams removed them from the chat (#17), which a member who left it is
// taken to meet too, as no run has seen.
export const PORTAL_ROOM_CLOSING_CAUSES = ['no_link', 'removed'] as const;

export type PortalRoomClosingCause = (typeof PORTAL_ROOM_CLOSING_CAUSES)[number];

// A sign-in URL for each tenant a notice names, in the order it lists them.
const signInUrlList = z.array(z.object({ tenant: z.string(), url: z.string() }));

export type SignInUrls = z.infer<typeof signInUrlList>;

// The names of the tenants whose access is being prepared for the person a notice speaks to: the
// account there is not ready, so that the notice gives no sign-in URL of them (#386). A notice that
// the homeserver outbox kept from before it came names none.
const preparingTenantList = z.array(z.string()).default([]);

const noticeSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('help') }),
	// In the unencrypted direct chat the bridge bot opened for a user whose own was encrypted (#271).
	z.object({ kind: z.literal('unencryptedDirectChat') }),
	z.object({ kind: z.literal('unknownCommand') }),
	z.object({ kind: z.literal('notOnAllowlist') }),
	// The answer to link: the sign-in URL of each tenant without an active link, and the tenants
	// without a link whose access is being prepared, which get no URL.
	z.object({
		kind: z.literal('signInUrls'),
		urls: signInUrlList,
		preparing: preparingTenantList
	}),
	// The first message to an internal user the allowlist names, in their direct chat with the bridge
	// bot: that they may link, what a link lets the bridge do in their name, and the sign-in offer of
	// each tenant of their entry without a link whose access is ready, then, once, that the access to
	// the others is being prepared and that the bot writes again (#37, #386).
	z.object({
		kind: z.literal('firstSignInUrls'),
		urls: signInUrlList,
		preparing: preparingTenantList
	}),
	// In the latest direct chat of a user the bridge bot offered sign-in URLs before, once the
	// allowlist names for them a tenant it did not offer: one added to their entry, newly declared,
	// or named again after the allowlist dropped it. The sign-in offer of each such tenant without a
	// link, and of no other (#37).
	z.object({ kind: z.literal('addedSignInUrls'), urls: signInUrlList }),
	// In the latest direct chat of a user the bridge bot told that their access to a tenant is being
	// prepared, once the account there is ready: the sign-in offer of each such tenant, and of no other
	// (#386).
	z.object({ kind: z.literal('readySignInUrls'), urls: signInUrlList }),
	// In the latest direct chat of a user the bridge bot wrote to before, once the allowlist names for
	// them a tenant whose access is being prepared, which it did not tell them of: that, and that it
	// writes again with the sign-in URL once the account there is ready (#386).
	z.object({ kind: z.literal('tenantsBeingPrepared'), tenants: z.array(z.string()).min(1) }),
	z.object({ kind: z.literal('allLinked') }),
	z.object({
		kind: z.literal('linkStatus'),
		// receivesEvents is false for a link whose account cannot receive Teams messages. broken is
		// missing from the notices the homeserver outbox kept from before it came, as is
		// beingPrepared, which is true for a tenant with no link whose access is being prepared.
		tenants: z.array(
			z.object({
				tenant: z.string(),
				linkKind: z.enum(LINK_KINDS).nullable(),
				broken: z.boolean().default(false),
				beingPrepared: z.boolean().default(false),
				receivesEvents: z.boolean()
			})
		)
	}),
	z.object({ kind: z.literal('unlinked'), tenants: z.array(z.string()) }),
	// At the bridge's start, in the direct chat where the bridge bot confirmed them, the links the
	// allowlist no longer allows ended: their tenants, null for one the bridge no longer declares.
	z.object({ kind: z.literal('linksEndedByAllowlist'), tenants: z.array(z.string().nullable()) }),
	// At the start of a bridge that is being removed, in the latest direct chat of each internal user
	// with the bridge bot, linked or not: the bridge is removed, and the bot leaves the chat (#318).
	z.object({ kind: z.literal('bridgeRemoved') }),
	// In each portal room of a bridge that is being removed, before the bridge bot and the ghosts
	// leave it: the room stays with its history, and no longer crosses (#318).
	z.object({ kind: z.literal('portalRoomUnbridged') }),
	// In a portal room that closes because no internal user with a link is left in its chat (#17),
	// before the bridge bot and the ghosts leave it: the room stays with its history, and no longer
	// crosses, and what to do to have the chat again, which depends on why no link reads it. A notice
	// queued before the cause existed says that the links ended.
	z.object({
		kind: z.literal('portalRoomClosed'),
		cause: z.enum(PORTAL_ROOM_CLOSING_CAUSES).default('no_link')
	}),
	// No link at all, or none with the tenant. The tenants whose access is being prepared are named
	// to a person with no link at all who asked for a chat, to tell them why they have none yet (#386).
	z.object({
		kind: z.literal('noLink'),
		tenant: z.string().nullable(),
		preparing: preparingTenantList
	}),
	z.object({ kind: z.literal('unknownTenant'), tenants: z.array(z.string()) }),
	z.object({
		kind: z.literal('linked'),
		tenant: z.string(),
		linkKind: z.enum(LINK_KINDS),
		email: z.string()
	}),
	z.object({ kind: z.literal('cannotReceiveEvents'), tenant: z.string() }),
	// The link broke, why, and the sign-in URL that relinks it. A notice queued before it had a
	// reason broke at a refused refresh.
	z.object({
		kind: z.literal('linkBroken'),
		tenant: z.string(),
		url: z.string(),
		reason: z.enum(LINK_BREAK_REASONS).default('SIGN_IN_REQUIRED')
	}),
	z.object({ kind: z.literal('chatUsage') }),
	// Kept for a row queued before several addresses made a group chat, which the outbox reads back.
	z.object({ kind: z.literal('groupChatNotYet') }),
	// The address the user gave, or the addresses of a group chat joined by commas: a display name
	// never waits in the database.
	z.object({ kind: z.literal('chatOpened'), email: z.string() }),
	z.object({ kind: z.literal('chatUnsupported'), email: z.string() }),
	z.object({ kind: z.literal('chatFailed'), email: z.string() }),
	z.object({ kind: z.literal('chatLinkBroken'), email: z.string(), tenant: z.string() }),
	// The address is the one of a tenant of the person's entry whose access is being prepared, where
	// they have no link yet (#386).
	z.object({ kind: z.literal('chatBeingPrepared'), email: z.string(), tenant: z.string() }),
	// The chat's portal room got encrypted, which the bridge relays no more (#12).
	z.object({ kind: z.literal('chatEncrypted'), email: z.string() }),
	// A group chat's request, with its addresses joined by commas.
	z.object({ kind: z.literal('groupChatOpened'), emails: z.string() }),
	z.object({ kind: z.literal('groupChatUnsupported'), emails: z.string() }),
	// Teams may have opened the chat: the bridge does not open it again.
	z.object({ kind: z.literal('groupChatUnknown'), emails: z.string() }),
	z.object({ kind: z.literal('groupChatNoLink') }),
	// A group chat's request, with its addresses joined by commas, whose people all have a link: they
	// talk in Twake Chat already, and no portal room mirrors a chat of linked people alone (#429). The
	// first when the link the chat would go through saw each of them, which creates nothing in Teams;
	// the second when the bridge learned it only once Teams listed the members of the chat it opened.
	z.object({ kind: z.literal('groupChatAllLinked'), emails: z.string() }),
	z.object({ kind: z.literal('groupChatOpenedNoRoom'), emails: z.string() }),
	// The add command (#436). The address is the one the user gave, which waits in the database with
	// the notice until it is sent, as a chat's does. A group is named by the id of its portal room: a
	// room's name holds the display names of Teams users, which never wait in the database, so that the
	// homeserver outbox reads the name when it sends the notice (findNoticeRooms).
	z.object({ kind: z.literal('addUsage') }),
	z.object({ kind: z.literal('addNoGroup') }),
	// The question, with the groups in the order the bridge kept them for the number that answers it,
	// each with the day its room opened, which tells apart groups that share a name.
	z.object({
		kind: z.literal('addWhichGroup'),
		email: z.string(),
		groups: z.array(z.object({ roomId: z.string(), openedAt: z.coerce.date() })).min(2)
	}),
	// A number that no group of the question bears, which has as many groups as the count says; and
	// one that names a group whose room is no longer one the bridge relays.
	z.object({ kind: z.literal('addWrongNumber'), count: z.number().int().min(2) }),
	z.object({ kind: z.literal('addGroupGone') }),
	// The ending of an addition: the person is in the group now, or was there already; Teams does not
	// find the address or refuses the addition, or no link of the person reaches the address; the
	// addition failed, or its link is broken.
	z.object({ kind: z.literal('addAdded'), email: z.string(), roomId: z.string() }),
	z.object({ kind: z.literal('addAlready'), email: z.string(), roomId: z.string() }),
	z.object({ kind: z.literal('addUnreachable'), email: z.string() }),
	z.object({ kind: z.literal('addUnsupported'), email: z.string() }),
	z.object({ kind: z.literal('addFailed'), email: z.string() }),
	z.object({ kind: z.literal('addLinkBroken'), email: z.string() }),
	// In reply to a message of a portal room that did not reach Teams, or may have.
	z.object({ kind: z.literal('sendFailed') }),
	z.object({ kind: z.literal('sendUnsupported') }),
	z.object({ kind: z.literal('sendUnknown') }),
	// In reply to a message none of the sender's links sent, while one was broken. A group's other
	// members read it: it names no tenant, and points to the sign-in URL, a secret of the bridge
	// bot's direct chat with the sender, without carrying it. In the 1:1's room of a licensed account
	// that points to the room of a guest account's, whose link still serves, the link to that room.
	z.object({
		kind: z.literal('sendLinkBroken'),
		guestRoomUrl: z.string().nullable().default(null)
	}),
	// In reply to an image larger than the bridge sends to Teams, in megabytes, while the bridge
	// admin turned file URLs off. The homeserver outbox reads back every notice it keeps: a kind
	// stays while a row may hold it.
	z.object({ kind: z.literal('imageTooLarge'), maxMegabytes: z.number().int().positive() }),
	// In reply to a file, a video or a sound, while the bridge admin turned file URLs off.
	z.object({ kind: z.literal('fileNotSent') }),
	// After what crossed of a Teams message, or alone when nothing did.
	z.object({ kind: z.literal('imagesNotShown'), count: z.number().int().positive() }),
	z.object({ kind: z.literal('attachmentsNotShown') }),
	z.object({ kind: z.literal('reactionNotSent') }),
	z.object({ kind: z.literal('reactionNotTakenBack') }),
	// In reply to a message the bridge sent to Teams, which an internal user edited or deleted in
	// Twake Chat, or to a message of a type the bridge does not carry (#11).
	z.object({ kind: z.literal('editNotSent') }),
	z.object({ kind: z.literal('deletionNotSent') }),
	// In reply to a message that an internal user edited or deleted in Twake Chat once the bridge no
	// longer held its ids (#552).
	z.object({ kind: z.literal('changeTooOld') }),
	z.object({ kind: z.literal('messageNotSent') }),
	// In reply to a message of a portal room that the bridge no longer knows, since its database was
	// restored from a backup taken before the room opened (#551).
	z.object({ kind: z.literal('roomForgotten') }),
	// In reply to a Teams message whose writer edited it in a way the portal room cannot show (#11).
	z.object({ kind: z.literal('editNotShown') }),
	// A portal room's first message, before its history: what does not cross (#11). The edits and
	// deletions made in Twake Chat cross when the tenant of the link that opens the room consented to
	// the bridge making them in Teams (#404), which the notice then leaves out of what does not. One
	// the homeserver outbox kept from before has no such consent.
	z.object({ kind: z.literal('openingNotice'), editsCross: z.boolean().default(false) }),
	// Once the bridge revoked an invite into a portal room that it did not send (#12).
	z.object({ kind: z.literal('inviteRevoked') }),
	// In a group's portal room, whose members invite and remove people (#15): once the bridge revoked
	// an invite of someone the room cannot take, and once Teams did not carry out an addition, whose
	// invite is revoked, or a removal, whose member comes back.
	z.object({ kind: z.literal('inviteRevokedGroup') }),
	z.object({ kind: z.literal('memberAdditionUnsupported') }),
	z.object({ kind: z.literal('memberAdditionFailed') }),
	z.object({ kind: z.literal('memberRemovalUnsupported') }),
	z.object({ kind: z.literal('memberRemovalFailed') }),
	// Once the bridge found a portal room encrypted, after which it relays the room no more (#12).
	z.object({ kind: z.literal('roomEncrypted') }),
	// In the bot's direct chat with a user who invited a ghost into a room the bridge did not
	// create, which the ghost declines (#12).
	z.object({ kind: z.literal('ghostInviteDeclined') }),
	// In the portal room of a licensed account's 1:1, once the Teams user it is with has a 1:1 with
	// one of the internal user's guest accounts too (#40): that account's tenant, and the link to
	// that chat's portal room. It names no one, since a display name never waits in the database.
	z.object({ kind: z.literal('guestAccountRoom'), tenant: z.string(), url: z.string() })
]);

export type Notice = z.infer<typeof noticeSchema>;

// Whom a notice speaks to (#352): a person, whom it answers or whose direct chat with the bridge
// bot it is posted in, and who reads it in their own language; or the whole room, whose members
// may each have another, and which reads the bridge's.
export type NoticeAudience =
	{ readonly kind: 'room' } | { readonly kind: 'person'; readonly matrixUserId: string };

// A notice that names a message's content: the files of a Teams message that did not cross, one
// name at least. The bridge bot posts it at once, and the database never holds it: the homeserver
// outbox, which keeps a notice until the homeserver took it, takes a Notice only.
export interface ContentNotice {
	readonly kind: 'filesNotShown';
	readonly names: readonly string[];
}

// The names of portal rooms as the homeserver gives them when a notice is sent, by room id: null for
// a room that has none, or whose name the bridge could not read.
export type RoomNames = ReadonlyMap<string, string | null>;

const NO_ROOM_NAMES: RoomNames = new Map();

// The portal rooms a notice names by their ids, whose names its text holds: the outbox reads them
// from the homeserver just before it renders the notice, since no display name waits in the
// database.
export function findNoticeRooms(notice: Notice): readonly string[] {
	switch (notice.kind) {
		case 'addWhichGroup':
			return notice.groups.map(({ roomId }) => roomId);
		case 'addAdded':
		case 'addAlready':
			return [notice.roomId];
		default:
			return [];
	}
}

export function renderNotice(
	notice: Notice | ContentNotice,
	language: Language,
	roomNames: RoomNames = NO_ROOM_NAMES
): string {
	const { bot } = CATALOGUES[language];
	const { linking, chats, messages, rooms, adds } = bot;
	switch (notice.kind) {
		case 'help':
			return bot.help.join('\n');
		case 'unencryptedDirectChat':
			return bot.unencryptedDirectChat;
		case 'unknownCommand':
			return bot.unknownCommand;
		case 'notOnAllowlist':
			return linking.notOnAllowlist;
		case 'signInUrls':
			return [
				...(notice.urls.length === 0
					? []
					: [linking.signInOffer.several, ...renderSignInUrls(linking, notice.urls)]),
				...renderPreparingTenants(linking, notice.preparing, language)
			].join('\n');
		case 'firstSignInUrls': {
			const several = notice.urls.length > 1;
			const preparing = notice.preparing.length > 0;
			// A first message that offers no URL says that the access is being prepared, and ends with the
			// pointer to the commands that a URL's validity ends with.
			if (notice.urls.length === 0) {
				return [
					linking.firstSignInUrls.introduction,
					linking.beingPrepared.announced(notice.preparing, FORMATS[language]),
					linking.firstSignInUrls.help
				].join('\n');
			}
			return [
				linking.firstSignInUrls.introduction,
				several ? linking.signInOffer.several : linking.signInOffer.one,
				...renderSignInUrls(linking, notice.urls),
				several ? linking.firstSignInUrls.validity.several : linking.firstSignInUrls.validity.one,
				...(preparing ? [linking.beingPrepared.announced(notice.preparing, FORMATS[language])] : [])
			].join('\n');
		}
		case 'addedSignInUrls':
			return [
				notice.urls.length > 1 ? linking.addedSignInUrls.several : linking.addedSignInUrls.one,
				...renderSignInUrls(linking, notice.urls)
			].join('\n');
		case 'readySignInUrls':
			return [
				notice.urls.length > 1 ? linking.readySignInUrls.several : linking.readySignInUrls.one,
				...renderSignInUrls(linking, notice.urls)
			].join('\n');
		case 'tenantsBeingPrepared':
			return linking.beingPrepared.announced(notice.tenants, FORMATS[language]);
		case 'allLinked':
			return linking.allLinked;
		case 'linkStatus':
			return [
				linking.linkStatus.title,
				...notice.tenants.map(({ tenant, linkKind, broken, beingPrepared, receivesEvents }) => {
					if (linkKind === null) {
						return beingPrepared
							? linking.linkStatus.preparing(tenant)
							: linking.linkStatus.none(tenant);
					}
					return broken
						? linking.linkStatus.broken(tenant, linkKind)
						: linking.linkStatus.active(tenant, linkKind, receivesEvents);
				})
			].join('\n');
		case 'unlinked':
			return linking.unlinked(notice.tenants);
		case 'linksEndedByAllowlist':
			return linking.linksEndedByAllowlist(
				computeEndedLinks(notice.tenants, language),
				FORMATS[language]
			);
		case 'bridgeRemoved':
			return linking.bridgeRemoved;
		case 'portalRoomUnbridged':
			return rooms.unbridged;
		case 'portalRoomClosed':
			return notice.cause === 'removed' ? rooms.closedAfterRemoval : rooms.closed;
		case 'noLink':
			return notice.tenant === null
				? [linking.noLink.any, ...renderPreparingTenants(linking, notice.preparing, language)].join(
						' '
					)
				: linking.noLink.tenant(notice.tenant);
		case 'unknownTenant':
			return linking.unknownTenant(notice.tenants);
		case 'linked':
			return linking.linked(notice.tenant, notice.linkKind, notice.email);
		case 'cannotReceiveEvents':
			return linking.cannotReceiveEvents(notice.tenant);
		case 'linkBroken':
			return [
				linking.linkBroken[notice.reason](notice.tenant),
				...renderSignInUrls(linking, [{ tenant: notice.tenant, url: notice.url }])
			].join('\n');
		case 'chatUsage':
			return chats.usage;
		case 'groupChatNotYet':
			return chats.usage;
		case 'groupChatOpened':
			return chats.groupOpened(notice.emails);
		case 'groupChatUnsupported':
			return chats.groupUnsupported(notice.emails);
		case 'groupChatUnknown':
			return chats.groupUnknown(notice.emails);
		case 'groupChatNoLink':
			return chats.groupNoLink;
		case 'groupChatAllLinked':
			return chats.groupAllLinked(notice.emails);
		case 'groupChatOpenedNoRoom':
			return chats.groupOpenedNoRoom(notice.emails);
		case 'addUsage':
			return adds.usage;
		case 'addNoGroup':
			return adds.noGroup;
		case 'addWhichGroup':
			return renderGroupQuestion(adds, notice, roomNames, FORMATS[language]);
		case 'addWrongNumber':
			return adds.wrongNumber(notice.count, FORMATS[language]);
		case 'addGroupGone':
			return adds.groupGone;
		case 'addAdded':
			return adds.added(notice.email, findRoomName(roomNames, notice.roomId));
		case 'addAlready':
			return adds.already(notice.email, findRoomName(roomNames, notice.roomId));
		case 'addUnreachable':
			return adds.unreachable(notice.email);
		case 'addUnsupported':
			return adds.unsupported(notice.email);
		case 'addFailed':
			return adds.failed(notice.email);
		case 'addLinkBroken':
			return adds.linkBroken(notice.email);
		case 'chatOpened':
			return chats.opened(notice.email);
		case 'chatUnsupported':
			return chats.unsupported(notice.email);
		case 'chatFailed':
			return chats.failed(notice.email);
		case 'chatEncrypted':
			return chats.encrypted(notice.email);
		case 'guestAccountRoom':
			return chats.guestAccountRoom(notice.tenant, notice.url);
		case 'chatLinkBroken':
			return chats.linkBroken(notice.email, notice.tenant);
		case 'chatBeingPrepared':
			return chats.beingPrepared(notice.email, notice.tenant);
		case 'sendFailed':
			return messages.failed;
		case 'sendUnsupported':
			return messages.unsupported;
		case 'sendUnknown':
			return messages.unknown;
		case 'sendLinkBroken':
			return notice.guestRoomUrl === null
				? messages.linkBroken
				: messages.linkBrokenBesideGuest(notice.guestRoomUrl);
		case 'imageTooLarge':
			return messages.imageTooLarge(notice.maxMegabytes);
		case 'fileNotSent':
			return messages.fileNotSent;
		case 'imagesNotShown':
			return messages.imagesNotShown(notice.count, FORMATS[language]);
		case 'filesNotShown':
			return messages.filesNotShown(notice.names, FORMATS[language]);
		case 'attachmentsNotShown':
			return messages.attachmentsNotShown;
		case 'reactionNotSent':
			return messages.reactionNotSent;
		case 'reactionNotTakenBack':
			return messages.reactionNotTakenBack;
		case 'editNotSent':
			return messages.editNotSent;
		case 'deletionNotSent':
			return messages.deletionNotSent;
		case 'changeTooOld':
			return messages.changeTooOld;
		case 'messageNotSent':
			return messages.notSent;
		case 'roomForgotten':
			return messages.roomForgotten;
		case 'editNotShown':
			return messages.editNotShown;
		case 'openingNotice':
			return notice.editsCross ? rooms.openingNoticeEditsCross : rooms.openingNotice;
		case 'inviteRevoked':
			return rooms.inviteRevoked;
		case 'inviteRevokedGroup':
			return messages.inviteRevokedGroup;
		case 'memberAdditionUnsupported':
			return messages.memberAdditionUnsupported;
		case 'memberAdditionFailed':
			return messages.memberAdditionFailed;
		case 'memberRemovalUnsupported':
			return messages.memberRemovalUnsupported;
		case 'memberRemovalFailed':
			return messages.memberRemovalFailed;
		case 'roomEncrypted':
			return rooms.encrypted;
		case 'ghostInviteDeclined':
			return chats.ghostInviteDeclined;
	}
}

// A room's name, or null for a room that has none, or whose name was not read. Any run of spaces and
// line breaks is one space, so that a name stays on its line: one that holds a line break would
// otherwise read as a line of the question that follows, such as "2. Another group".
function findRoomName(roomNames: RoomNames, roomId: string): string | null {
	const name = roomNames.get(roomId)?.replace(/\s+/gu, ' ').trim();
	return name === undefined || name === '' ? null : name;
}

// The question of the add command: its first line, then each group on a line of its own, numbered
// from 1 in the order the notice gives. Two groups may share a name, or the names of the same people:
// the number is what tells them apart, and, on the lines of a shared name, the day the room opened.
function renderGroupQuestion(
	texts: AddTexts,
	notice: Extract<Notice, { readonly kind: 'addWhichGroup' }>,
	roomNames: RoomNames,
	formats: Formats
): string {
	const names = notice.groups.map(
		({ roomId }) => findRoomName(roomNames, roomId) ?? texts.unnamedGroup
	);
	const counts = new Map<string, number>();
	for (const name of names) {
		counts.set(name.toLowerCase(), (counts.get(name.toLowerCase()) ?? 0) + 1);
	}
	const lines = notice.groups.map(({ openedAt }, index) => {
		const name = names[index] ?? texts.unnamedGroup;
		const isShared = (counts.get(name.toLowerCase()) ?? 0) > 1;
		const opened = isShared ? ` (${texts.openedOn(formats.day(openedAt))})` : '';
		return `${String(index + 1)}. ${name}${opened}`;
	});
	return [texts.whichGroup(notice.email, ADD_QUESTION_MINUTES, formats), ...lines].join('\n');
}

// A tenant's sign-in URL on a line of its own, for each tenant a notice names, then the line that
// tells what Microsoft asks at them.
function renderSignInUrls(texts: LinkingTexts, urls: SignInUrls): string[] {
	return [...urls.map(({ tenant, url }) => texts.signInLine(tenant, url)), texts.microsoftAsks];
}

// What a notice that answers a command says of the tenants it gives no sign-in URL of, because the
// access there is being prepared: one line, or none when there are none.
function renderPreparingTenants(
	texts: LinkingTexts,
	tenants: readonly string[],
	language: Language
): string[] {
	return tenants.length === 0 ? [] : [texts.beingPrepared.unavailable(tenants, FORMATS[language])];
}

// The links the allowlist no longer allows, by their tenants, in the order of their names in the
// language: those the bridge no longer declares have no name to give, and the text counts them
// together last, as "Contoso and a tenant removed from the bridge".
function computeEndedLinks(tenants: readonly (string | null)[], language: Language): EndedLinks {
	return {
		named: [...new Set(tenants.filter((tenant) => tenant !== null))].sort((one, other) =>
			one.localeCompare(other, language)
		),
		removed: tenants.filter((tenant) => tenant === null).length,
		several: tenants.length > 1
	};
}

// A notice read back from the database is checked like any external data.
export function parseNotice(value: unknown): Notice | null {
	const parsed = noticeSchema.safeParse(value);
	return parsed.success ? parsed.data : null;
}
