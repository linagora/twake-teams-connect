import { Parser } from 'htmlparser2';

import { escapeHtml } from '../../infra/html.js';
import { makeShownName } from '../../infra/shown-name.js';
import {
	CHANGE_TYPES,
	isSameTeamsUser,
	isSameTenant,
	type AdapterResult,
	type ImageContent,
	type LinkAccess,
	type LinkedAccount,
	type MessageBody,
	type MessageFile,
	type MessageImage,
	type NotificationUrls,
	type ResolvedIdentity,
	type ServedFile,
	type SubscriptionRequest,
	type TeamsUser,
	type TeamsUserType
} from '../port.js';

// What the bridge sends Graph and how it reads Graph's statuses, which the simulator plays as Graph
// does: both adapters build their requests and map their failures here.

// Graph serves a hosted content's bytes "1 rps per chat", with "a sustained limit of approximately
// 83 percent of the listed value" over a longer window (Throttling limits, updated 2026-11-19, read
// 2026-12-06: docs/research/2026-12-06-media-both-ways.md, A.2): an adapter keeps a chat's image
// reads 1.2 seconds apart.
export const IMAGE_READ_SPACING_MS = 1_200;

// The address Graph gives an image it hosts in a message, in the message's body: the $value of the
// message's hosted content (List messages in a chat, updated 2025-07-23, read 2026-12-06: the media
// note, A.1). The id is percent-encoded, since the base64 it is holds `=`, and may hold `+` and `/`:
// Graph answered `200` with the same bytes to the encoded id and to the bare one, for five images
// whose ids ended with two `=` signs (run of 2026-12-25, 23:58 Paris time).
export function makeHostedContentUrl(chatId: string, messageId: string, imageId: string): string {
	return `https://graph.microsoft.com/v1.0/chats/${chatId}/messages/${messageId}/hostedContents/${encodeURIComponent(imageId)}/$value`;
}

// The id of a hosted content is, as far as nine of them showed (the run of 2026-12-25 that followed
// R18, 23:32 Paris time), the base64 of `id=x_0-<region>-<hex>,type=1,url=https://<host>/v1/objects/
// 0-<region>-<hex>/views/…`. Each edit that sends the image's tag back adds one more `x_` after
// `id=`, and nothing else: the same stored object, the same bytes, and only the last two ids read.
// The image's key is its id with a single `x_`, the form of an image no edit changed, so that an
// image the bridge relayed before an edit, whose id was recorded as it was, keeps its key.
// Microsoft promises none of it: an id whose decoded text has another form is its own key, which
// gives the behaviour the bridge had before it knew of the prefix: an edited image reads as a new
// one. An id with a single prefix is returned as it came, so that nothing depends on how this
// would write it again.
const EDITED_ID_PREFIX = /^id=((?:x_)+)/;

export function computeImageKey(id: string): string {
	const decoded = Buffer.from(id, 'base64').toString('utf8');
	const prefix = EDITED_ID_PREFIX.exec(decoded)?.[1];
	if (prefix === undefined || prefix.length === 2) return id;
	return Buffer.from(`id=x_${decoded.slice('id='.length + prefix.length)}`, 'utf8').toString(
		'base64'
	);
}

const GRAPH_HOST = 'graph.microsoft.com';
const HOSTED_CONTENT_PATH =
	/^\/(?:v1\.0|beta)\/chats\/[^/]+\/messages\/[^/]+\/hostedContents\/([^/]+)\/\$value$/;

// The images Teams hosts in a message, in the order its body shows them: each is an img whose src
// is its hosted content's $value at Graph, beside an empty attachments (the media note, A.1). An img
// of another source, such as a picture of another site, is not one, nor is a custom emoji, which
// Teams holds in the same store but writes as a customemoji element. An image is listed once by
// its key, its first tag: two tags of one object, one with the prefix of another edit, would show
// it twice in the room, where only one record of it is kept.
export function getHostedImages(body: MessageBody): MessageImage[] {
	if (body.contentType !== 'html') return [];
	const images: MessageImage[] = [];
	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				if (name !== 'img') return;
				const id = readHostedContentId(attributes['src']);
				if (id === null) return;
				const key = computeImageKey(id);
				if (images.some((image) => image.key === key)) return;
				images.push({
					id,
					key,
					width: parseDimension(attributes['width']),
					height: parseDimension(attributes['height'])
				});
			}
		},
		{ decodeEntities: true, recognizeSelfClosing: true }
	);
	parser.write(body.content);
	parser.end();
	return images;
}

// An attachment of a message, as Graph lists it with the message.
export interface MessageAttachment {
	readonly id?: string | null | undefined;
	readonly contentType?: string | null | undefined;
	readonly contentUrl?: string | null | undefined;
	readonly name?: string | null | undefined;
}

// The files a message attaches: its attachments of contentType reference, each with the URL of the
// file (port.ts, MessageFile). Attachments that name one URL name one file, which is read and
// uploaded once: the first of them stands for it. A file's name is one line of what shows, or the
// attachment's id when it shows nothing.
export function getAttachedFiles(attachments: readonly MessageAttachment[]): MessageFile[] {
	const locations = new Set<string>();
	return attachments.flatMap(({ id, contentType, contentUrl, name }) => {
		if (contentType !== 'reference' || !isFilled(id) || !isFilled(contentUrl) || !isFilled(name)) {
			return [];
		}
		if (locations.has(contentUrl)) return [];
		locations.add(contentUrl);
		return [{ id, name: makeShownName(name) || id, location: contentUrl }];
	});
}

// The id the Shares API reads a file by, from its URL: "First, use base64 encode the URL.", then
// "Convert the base64 encoded result to unpadded base64url format by removing = characters from
// the end of the value, replacing / with _ and + with -.", then "Append u! to be beginning of the
// string." (Access shared items, updated 2025-07-23, read 2026-12-12; run R3, 2026-12-12).
export function makeShareId(url: string): string {
	return `u!${Buffer.from(url, 'utf8').toString('base64url')}`;
}

function isFilled(value: string | null | undefined): value is string {
	return typeof value === 'string' && value !== '';
}

// The messages a reply quotes: "An attachment object contains a message when a chat includes a
// reply to a specific message", of contentType messageReference, whose id is the quoted message's
// (Working with Microsoft Teams messaging APIs in Microsoft Graph, updated 2026-05-02, read
// 2026-12-07: docs/research/2026-12-07-beyond-plain-text.md, A.3).
export function getQuotedMessageIds(attachments: readonly MessageAttachment[]): string[] {
	return attachments.flatMap(({ id, contentType }) =>
		contentType === 'messageReference' && isFilled(id) ? [id] : []
	);
}

// The attachments of a message the bridge shows nothing of, by their content type: neither a file,
// a reference, nor a quote, a messageReference, but a card, a forwarded message, a meeting or a tab,
// which a message may attach too (Working with Microsoft Teams messaging APIs in Microsoft Graph,
// updated 2026-05-02, read 2026-12-06: docs/research/2026-12-06-media-both-ways.md, A.1, 5). A
// file reference Teams has not filled yet, as a pasted image's may be at a message's first read,
// counts as no such attachment.
export function computeUnshownAttachmentCount(attachments: readonly MessageAttachment[]): number {
	return attachments.filter(
		({ contentType }) => contentType !== 'reference' && contentType !== 'messageReference'
	).length;
}

// Where an img source that is no hosted content Graph serves points, by kind only.
export type ImageSourceKind =
	| 'graph-hosted-content'
	| 'graph'
	| 'teams-media'
	| 'sharepoint'
	| 'other-site'
	| 'data'
	| 'relative'
	| 'none';

const MAX_SOURCE_KINDS = 5;

// The kind of each img source of the body that is no hosted content Graph serves, so that a log
// line tells what a pasted image looks like to the bridge without any part of its address: #78
// asks that logs hold "neither the image, nor its URL".
export function computeOtherImageSourceKinds(body: MessageBody): ImageSourceKind[] {
	if (body.contentType !== 'html') return [];
	const kinds: ImageSourceKind[] = [];
	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				if (name !== 'img' || kinds.length >= MAX_SOURCE_KINDS) return;
				const src = attributes['src'];
				if (readHostedContentId(src) === null) kinds.push(computeSourceKind(src));
			}
		},
		{ decodeEntities: true, recognizeSelfClosing: true }
	);
	parser.write(body.content);
	parser.end();
	return kinds;
}

function computeSourceKind(src: string | undefined): ImageSourceKind {
	if (src === undefined || src === '') return 'none';
	if (src.startsWith('data:')) return 'data';
	if (!URL.canParse(src)) return 'relative';
	const { hostname, pathname } = new URL(src);
	if (hostname === GRAPH_HOST) {
		return pathname.includes('/hostedContents/') ? 'graph-hosted-content' : 'graph';
	}
	if (hostname.endsWith('.asm.skype.com') || hostname.endsWith('.teams.microsoft.com')) {
		return 'teams-media';
	}
	return hostname.includes('.sharepoint.') ? 'sharepoint' : 'other-site';
}

function readHostedContentId(src: string | undefined): string | null {
	if (src === undefined || !URL.canParse(src)) return null;
	const url = new URL(src);
	if (url.protocol !== 'https:' || url.hostname !== GRAPH_HOST) return null;
	const segment = HOSTED_CONTENT_PATH.exec(url.pathname)?.[1];
	if (segment === undefined) return null;
	try {
		return decodeURIComponent(segment);
	} catch {
		return null;
	}
}

// The width or height an img's attribute gives, in pixels.
function parseDimension(value: string | undefined): number | null {
	if (value === undefined || !/^\d+$/.test(value)) return null;
	const pixels = Number(value);
	return pixels > 0 ? pixels : null;
}

// The body of a message the bridge sends, as Graph receives it: plain text, which Graph gives
// back as sent (contract run against Graph, 2026-12-06), or HTML that shows the images it hosts.
export interface MessageCreation {
	readonly body: MessageBody;
	readonly hostedContents?: readonly HostedContentCreation[];
}

// An image a message hosts, which its body names by a temporary id: "The temporaryId in the
// hostedContents collection is a random ID but must be the same across the body and hostedContents
// elements", and "contentBytes must be set to binary string Base64-encoded bytes" (Send
// chatMessage, Example 6, updated 2026-05-19, read 2026-12-06:
// docs/research/2026-12-06-media-both-ways.md, B.1).
export interface HostedContentCreation {
	readonly '@microsoft.graph.temporaryId': string;
	readonly contentBytes: string;
	readonly contentType: string;
}

const IMAGE_TEMPORARY_ID = '1';

export function makeMessageCreation(text: string): MessageCreation {
	return { body: { contentType: 'text', content: text } };
}

// The image after its caption, when there is one, as Example 6 sends an inline image (B.1).
export function makeImageMessageCreation(caption: string, image: ImageContent): MessageCreation {
	return {
		body: {
			contentType: 'html',
			content: `${makeCaptionHtml(caption)}<p><img src="../hostedContents/${IMAGE_TEMPORARY_ID}/$value"></p>`
		},
		hostedContents: [
			{
				'@microsoft.graph.temporaryId': IMAGE_TEMPORARY_ID,
				contentBytes: Buffer.from(image.bytes).toString('base64'),
				contentType: image.contentType
			}
		]
	};
}

// The file's name, which opens its file URL, after the caption, when there is one, and before what
// the bridge says of the file.
export function makeFileUrlMessageCreation(caption: string, file: ServedFile): MessageCreation {
	const anchor = `<a href="${escapeHtml(file.url)}">${escapeHtml(file.name)}</a>`;
	return {
		body: {
			contentType: 'html',
			content: `${makeCaptionHtml(caption)}<p>${anchor} (${escapeHtml(file.details)})</p>`
		}
	};
}

// A caption's paragraph, or nothing for none.
function makeCaptionHtml(caption: string): string {
	return caption === '' ? '' : makeHtmlParagraph(caption);
}

// A reply with a quote of one of the chat's messages, as replyWithQuote takes it: messageIds, "List
// of message IDs in a chat that are replied to with a quote.", and replyMessage, "The message body
// for the reply." Its example sends a body without a contentType, and answers a message whose HTML
// body names the quoted message in an attachment element before the text (chatMessage:
// replyWithQuote, updated 2026-05-12, read 2026-12-07): the text goes as HTML, which keeps it as
// written, as a caption does. Run R16 of docs/research/2026-12-07-beyond-plain-text.md checks it.
export interface ReplyCreation {
	readonly messageIds: readonly string[];
	readonly replyMessage: MessageCreation;
}

export function makeReplyCreation(quotedMessageId: string, text: string): ReplyCreation {
	return {
		messageIds: [quotedMessageId],
		replyMessage: { body: { contentType: 'html', content: makeHtmlParagraph(text) } }
	};
}

// Plain text as an HTML paragraph that shows it as written, its line breaks included.
function makeHtmlParagraph(text: string): string {
	return `<p>${escapeHtml(text).replaceAll('\n', '<br>')}</p>`;
}

// An attachment as Graph gave it with a message, whole: an edit sends the attachments back as it
// read them, for Graph keeps a reply's quote only then (run R18, 2026-12-25:
// docs/research/2026-12-07-beyond-plain-text.md, "Result of R18, 2026-12-25").
export type RawAttachment = Readonly<Record<string, unknown>>;

// What an edit sends: "the properties that need to be changed" (Update chatMessage, updated
// 2026-04-03, read 2026-12-25), which are the body and, for a message that has them, its attachments.
export interface MessageEdit {
	readonly body: MessageBody;
	readonly attachments?: readonly RawAttachment[];
}

// A message as an edit or a deletion reads it before it changes it: who wrote it, whether its writer
// deleted it, its body, and its attachments as Graph gave them.
export interface MessageToChange {
	readonly senderId: string | null;
	readonly isDeleted: boolean;
	readonly body: MessageBody;
	readonly attachments: readonly RawAttachment[];
}

// What an edit sends again of the message it replaces: the tags that name the messages a reply
// quotes, which come first, the images' tags, and the tags that name the other attachments, which
// come last, as a file's does (run R3).
interface KeptParts {
	readonly quotes: string[];
	readonly images: string[];
	readonly others: string[];
}

// An edit replaces the whole message: "specifying the properties that need to be changed" (Update
// chatMessage, updated 2026-04-03, read 2026-12-25) was no promise that the rest stays. Run R18
// (2026-12-25) saw each of these go with a 204 all the same: the quote of a reply when the edit sent
// back the tag alone, or the text alone; an image when the edit sent the text alone; a mention. It
// saw them stay when the edit sent back the `<attachment>` tag and the attachments as read, and the
// `<img>` tag as read. The tag of every image goes back, whatever its address: an image of another
// site, which stays at that site, went with an edit of the text alone and stayed with the tag as
// read, at the same address (a run of 2026-12-25 after R18, 23:30 Paris time). The new text, as a
// paragraph, goes between the quotes and the images; a mention and the text's formatting are gone.
// The body is HTML, whatever the message was: a message the bridge created as text turned to HTML at
// an edit in HTML, and stayed text at one in text (a run of 2026-12-25 after R18), where the HTML
// is the one path that holds the quote's tag. Teams writes an emoji as an element of its own, not as
// an image (Get chatMessage, example 4, updated 2025-07-23, read 2026-12-05, as `text.ts` cites
// it), so that no `<img>` stands for a character of the text.
export function makeMessageEdit(
	{ body, attachments }: Pick<MessageToChange, 'body' | 'attachments'>,
	text: string
): MessageEdit {
	const kept = findKeptParts(body, attachments);
	const content = [...kept.quotes, makeCaptionHtml(text), ...kept.images, ...kept.others].join('');
	return {
		body: { contentType: 'html', content },
		...(attachments.length === 0 ? {} : { attachments })
	};
}

function findKeptParts(body: MessageBody, attachments: readonly RawAttachment[]): KeptParts {
	const kept: KeptParts = { quotes: [], images: [], others: [] };
	if (body.contentType !== 'html') return kept;
	const quotedIds = new Set(
		attachments.flatMap((attachment) => {
			const id = attachment['id'];
			return attachment['contentType'] === 'messageReference' && typeof id === 'string' ? [id] : [];
		})
	);
	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				if (name === 'attachment') {
					const id = attributes['id'];
					if (!isFilled(id)) return;
					const tag = `<attachment id="${escapeHtml(id)}"></attachment>`;
					(quotedIds.has(id) ? kept.quotes : kept.others).push(tag);
				} else if (name === 'img') {
					kept.images.push(makeImageTag(attributes));
				}
			}
		},
		{ decodeEntities: true, recognizeSelfClosing: true }
	);
	parser.write(body.content);
	parser.end();
	return kept;
}

const ATTRIBUTE_NAME = /^[A-Za-z][A-Za-z0-9:_-]*$/;

// The image's tag as it was read, each attribute again between quotes.
function makeImageTag(attributes: Readonly<Record<string, string>>): string {
	const written = Object.entries(attributes)
		.filter(([name]) => ATTRIBUTE_NAME.test(name))
		.map(([name, value]) => `${name}="${escapeHtml(value)}"`);
	return `<img ${written.join(' ')}>`;
}

// What Graph answers an edit or a deletion of a message that the access's account did not write:
// 403 Forbidden with the code it gives a message deleted too (run R18). The adapters answer it
// before the call, so that the bridge never touches a message that the author of its change did not
// write.
export const NOT_THE_AUTHOR: FailedResult = { ok: false, failure: 'REFUSED', isForbidden: true };

// What the message read says of an edit asked for: null when it goes on, or the failure that ends it.
// A message deleted in Teams has nothing to edit, whoever wrote it, and an edit of one the account
// did not write is refused.
export function checkEdit(message: MessageToChange, account: LinkedAccount): FailedResult | null {
	if (message.isDeleted) return { ok: false, failure: 'NOT_FOUND' };
	return isAuthor(message, account) ? null : NOT_THE_AUTHOR;
}

// The same for a deletion: 'done' for a message deleted in Teams already, which a second deletion
// leaves as it is (run R18 answered it 204), whoever wrote it.
export function checkDeletion(
	message: MessageToChange,
	account: LinkedAccount
): FailedResult | 'done' | null {
	if (message.isDeleted) return 'done';
	return isAuthor(message, account) ? null : NOT_THE_AUTHOR;
}

function isAuthor(message: MessageToChange, account: LinkedAccount): boolean {
	return message.senderId?.toLowerCase() === account.teamsUserId.toLowerCase();
}

// The body of a subscription request, as Graph receives it.
export interface SubscriptionCreation extends NotificationUrls {
	readonly changeType: string;
	readonly resource: string;
	readonly expirationDateTime: string;
	readonly clientState: string;
	readonly includeResourceData: boolean;
}

// A subscription to the chat messages of the link's account, without resource data (ADR 0005).
export function makeSubscriptionCreation(
	access: LinkAccess,
	request: SubscriptionRequest
): SubscriptionCreation {
	return {
		changeType: CHANGE_TYPES.join(','),
		notificationUrl: request.notificationUrl,
		lifecycleNotificationUrl: request.lifecycleNotificationUrl,
		resource: `/users/${access.teamsUserId}/chats/getAllMessages`,
		expirationDateTime: request.expiresAt.toISOString(),
		clientState: request.clientState,
		includeResourceData: false
	};
}

// A chat member's role at its creation: "Each member must be assigned a role of owner or guest",
// "In-tenant guest users must be assigned the guest role", and "Out-of-tenant external users must be
// assigned with owner role" (Create chat, updated 2025-12-03, read 2026-12-24).
export type CreationRole = 'owner' | 'guest';

// A member as Create chat and Add member take them: both pages give a conversationMember.
export interface MemberCreation {
	readonly '@odata.type': '#microsoft.graph.aadUserConversationMember';
	readonly roles: readonly CreationRole[];
	// The user, bound by id or by user principal name, as Create chat's examples bind them. Add
	// member's examples write `users/{id}` where these write `users('{id}')` (updated 2025-07-23,
	// read 2026-12-24): the run against Graph tells whether it takes this form there.
	readonly 'user@odata.bind': string;
	// The tenant of a user of another tenant than the account's, beside the binding, as Create chat's
	// Example 7 (updated 2025-12-03) and Add member's Example 6 (updated 2025-07-23) give it, read
	// 2026-12-24; left out for the account's own.
	readonly tenantId?: string;
}

// The body of a chat's creation, as Graph receives it: the link's account and the others.
export interface ChatCreation {
	readonly chatType: 'oneOnOne' | 'group';
	readonly members: readonly MemberCreation[];
}

// Graph's users, which a member's binding names whatever adapter sends it.
export const GRAPH_USERS_URL = 'https://graph.microsoft.com/v1.0/users';

export function makeChatCreation(
	access: LinkAccess,
	accountType: TeamsUserType,
	person: ResolvedIdentity
): ChatCreation {
	return {
		chatType: 'oneOnOne',
		members: [
			makeAccountMember(access, accountType),
			makeMemberCreation(person.userReference, computeCreationRole(person.type))
		]
	};
}

// Every member is listed, "including the user who initiates the create request", which a group's
// creation does as a 1:1's does.
export function makeGroupChatCreation(
	access: LinkAccess,
	accountType: TeamsUserType,
	people: readonly ResolvedIdentity[]
): ChatCreation {
	return {
		chatType: 'group',
		members: [
			makeAccountMember(access, accountType),
			...people.map((person) => makePersonMember(access, person))
		]
	};
}

function makeAccountMember(access: LinkAccess, accountType: TeamsUserType): MemberCreation {
	return makeMemberCreation(access.teamsUserId, computeCreationRole(accountType));
}

// The member of a group chat that a creation or an addition names, a person other than the link's
// account: one of the account's tenant takes the role of their type, a guest the role guest; one of
// another tenant takes the role owner, whatever their type there, with their tenant beside their
// binding.
export function makePersonMember(access: LinkedAccount, person: ResolvedIdentity): MemberCreation {
	if (isSameTenant(person.tenantId, access.tenantId)) {
		return makeMemberCreation(person.userReference, computeCreationRole(person.type));
	}
	return makeMemberCreation(person.userReference, 'owner', person.tenantId);
}

function computeCreationRole(type: TeamsUserType): CreationRole {
	return type === 'Guest' ? 'guest' : 'owner';
}

// The binding puts the reference between single quotes, where a quote is written twice: "if any
// parameter values also contain single quotes, they should be double escaped" (Use query
// parameters, updated 2026-03-07, read 2026-12-06), which the page shows in a $filter.
function makeMemberCreation(
	userReference: string,
	role: CreationRole,
	tenantId?: string
): MemberCreation {
	return {
		'@odata.type': '#microsoft.graph.aadUserConversationMember',
		roles: [role],
		'user@odata.bind': `${GRAPH_USERS_URL}('${userReference.replaceAll("'", "''")}')`,
		...(tenantId === undefined ? {} : { tenantId })
	};
}

// A member of a chat with the id of their membership, as Graph lists the chat's members. Remove
// member takes a `{membership-id}`, which is no user id: a member's `id` differs from their `userId`
// in List members' example, and "The membership IDs returned by the server must be treated as opaque
// strings" (Remove member from a chat, updated 2025-07-23, and List members of a chat, updated
// 2026-06-19, read 2026-12-24).
export interface ChatMembership {
	readonly membershipId: string;
	readonly user: TeamsUser;
}

export function findMembershipId(
	memberships: readonly ChatMembership[],
	user: TeamsUser
): string | null {
	const found = memberships.find((membership) => isSameTeamsUser(membership.user, user));
	return found?.membershipId ?? null;
}

// The settings of a tenant that Microsoft's own pages name as what refuses an invitation of a guest
// account, as far as an answer tells which: the tenant's guest invite settings, which "verify that
// your user account is authorized to invite external users" (Troubleshoot B2B issues, updated
// 2026-12-08, read 2026-12-25), and its cross-tenant access settings, whose message reads "This
// invitation is blocked by cross-tenant access settings" (the same page). The third setting that
// refuses invitations, the collaboration restrictions that allow or deny domains, "fail[s] and the
// inviter sees a blocked-domain message" (Allow or block invitations, updated 2026-08-14, read
// 2026-12-25), which no page quotes: an answer that no word names is told apart by none.
export const INVITATION_SETTINGS = [
	'guest invite settings',
	'cross-tenant access settings'
] as const;
export type InvitationSetting = (typeof INVITATION_SETTINGS)[number];

// Which of the settings the message of Microsoft's refusal names, by the words of its documented
// texts, or none. The message is read here and goes no further: it holds a tenant's id, and the
// bridge does not control its text.
export function findInvitationSetting(message: string): InvitationSetting | null {
	if (/cross-tenant access settings/i.test(message)) return 'cross-tenant access settings';
	if (/invitations have been disabled/i.test(message)) return 'guest invite settings';
	return null;
}

// Whether the message of Graph's refusal names a licence, as "Failed to get license information for
// the user", which people report to Microsoft (docs/microsoft-events.md). It is told in the logs, for
// the run that settles what Graph answers to an account without one (T11), and decides nothing: one
// of those people held a licence, and the sentence may tell a failure of Microsoft's own.
export function isAboutLicence(message: string): boolean {
	return /\blicen[cs]e/i.test(message);
}

// How a call to Microsoft failed: an answer with a status other than a success, the wait its
// Retry-After header asked for, the error code Graph or the token endpoint answered, the AADSTS
// numbers of a token endpoint's error, the error its WWW-Authenticate challenge named, such as
// insufficient_claims for a claims challenge, the setting of the tenant that the words of its
// message name, where they do, and whether they name a licence; an answer the bridge did not expect;
// a content that goes past the bytes the caller takes, which is read no further; or none, for a
// request that never left the bridge or one whose answer did not come.
export type CallFailure =
	| {
			readonly kind: 'answered';
			readonly status: number;
			readonly retryAfterMs: number | null;
			readonly code: string | null;
			readonly errorCodes: readonly number[];
			readonly challenge: string | null;
			readonly blockedBy: InvitationSetting | null;
			readonly namesLicence: boolean;
	  }
	| { readonly kind: 'unexpected' }
	| { readonly kind: 'tooLarge' }
	| { readonly kind: 'unsent' }
	| { readonly kind: 'unanswered' };

export type CallResult<T> =
	{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly failure: CallFailure };

// Graph answers 404 for a subscription that expired or was deleted (feasibility study, §8.3, from
// Update subscription), and for a message it does not hold, as the contract suite checks. A request
// it throttles gets "429 Too Many Requests and the requests fail", to be tried again after "the
// number of seconds specified in the Retry-After header" (Throttling, updated 2025-08-06, read
// 2026-12-07); a 503's "request after a delay, the length of which can be specified in a
// Retry-After header" (Microsoft Graph error responses, updated 2025-08-06, read 2026-12-07). Any
// failure of Microsoft's, or no answer, leaves the operation to a later attempt; an unexpected
// answer, like any other status, would come again. A 401 says the "required authentication
// information is either missing or not valid for the resource" (the same page, read 2026-12-13):
// the link's access token, which a refresh gave moments before, so that its user signs in again;
// to one it never issued, Graph answered 401 with code InvalidAuthenticationToken (contract run,
// 2026-12-13). A claims challenge comes as a 401 whose challenge names insufficient_claims, and
// Graph sends one "only if the calling client app declares that it's capable of handling them",
// which the bridge does not (Claims challenges, updated 2026-12-05, read 2026-12-13): one sent all
// the same reads as any 401, since only the user's sign-in can satisfy its claims. A 402 reads as a
// 403, a refusal of the account: a page that Microsoft retired with the metered Teams APIs gave it to
// the messages read for an unlicensed user (docs/microsoft-events.md); no run has met one.
export function toAdapterFailure(failure: CallFailure): FailedResult {
	if (failure.kind === 'unsent' || failure.kind === 'unanswered') {
		return { ok: false, failure: 'TRANSIENT' };
	}
	if (failure.kind === 'unexpected') return { ok: false, failure: 'REFUSED' };
	if (failure.kind === 'tooLarge') return { ok: false, failure: 'UNSUPPORTED' };
	const { status, retryAfterMs } = failure;
	const wait = retryAfterMs === null ? {} : { retryAfterMs };
	if (status === 401) return { ok: false, failure: 'SIGN_IN_REQUIRED' };
	if (status === 429) return { ok: false, failure: 'RATE_LIMITED', ...wait };
	if (status >= 500) return { ok: false, failure: 'TRANSIENT', ...wait };
	if (status === 402 || status === 403) return toForbidden(failure, 'REFUSED');
	return { ok: false, failure: status === 404 ? 'NOT_FOUND' : 'REFUSED' };
}

function toForbidden(failure: CallFailure, reading: FailedResult['failure']): FailedResult {
	const namesLicence = failure.kind === 'answered' && failure.namesLicence;
	return {
		ok: false,
		failure: reading,
		isForbidden: true,
		...(namesLicence ? { namesLicence } : {})
	};
}

// A call's failure as the adapter's result gives it.
export type FailedResult = Extract<AdapterResult<never>, { readonly ok: false }>;

// An invitation that Microsoft refused: the adapter's failure, and the setting of the tenant that
// the refusal points to where it can be told. An invitation is refused with 403 where the account
// may not invite: "the signed-in user must be assigned a supported Microsoft Entra role" or the
// tenant admin must not have restricted "the default user permissions" (Create invitation, updated
// 2025-07-30, read 2026-12-25), which is the guest invite settings: Graph answered so, `403 Forbidden`,
// in a tenant that restricts them (docs/test-report.md, 2026-12-26).
export interface InvitationFailure {
	readonly failure: FailedResult['failure'];
	readonly retryAfterMs?: number;
	readonly setting: InvitationSetting | null;
}

export function toInvitationFailure(failure: CallFailure): InvitationFailure {
	const { failure: adapterFailure, retryAfterMs } = toAdapterFailure(failure);
	const named = failure.kind === 'answered' ? failure.blockedBy : null;
	const setting =
		named ??
		(failure.kind === 'answered' && failure.status === 403 ? 'guest invite settings' : null);
	return {
		failure: adapterFailure,
		...(retryAfterMs === undefined ? {} : { retryAfterMs }),
		setting
	};
}

// The token endpoint's invalid_client: "Client authentication failed", for which "the Application
// Administrator updates the credentials" (Microsoft Entra authentication and authorization error
// codes, updated 2026-12-05, read 2026-12-13), as for a client secret wrong or expired, AADSTS7000215
// and AADSTS7000222 there. The bridge's own credentials, then, which no link's sign-in mends. The
// token endpoint's 401 belongs to a client that failed to authenticate (The OAuth 2.0 Authorization
// Framework, RFC 6749, section 5.2), not to a link's access token as Graph's does: one without
// invalid_client stays REFUSED, and the error read below tells a refresh that needs a sign-in.
//
// Its unauthorized_client is about the app itself, which is disabled, AADSTS7000112, or is not in the
// user's tenant (the same page, read 2026-12-30). A refresh is taken to get it when Microsoft cuts
// LINAGORA's access or a tenant admin takes the app out, which no run has met yet: it says no more of
// a link than rejected credentials do.
const APP_ERRORS: ReadonlySet<string> = new Set(['invalid_client', 'unauthorized_client']);

export function toTokenFailure(failure: CallFailure): AdapterResult<never> {
	if (failure.kind !== 'answered') return toAdapterFailure(failure);
	if (failure.code !== null && APP_ERRORS.has(failure.code)) {
		return { ok: false, failure: 'CREDENTIALS_REJECTED' };
	}
	return failure.status === 401 ? { ok: false, failure: 'REFUSED' } : toAdapterFailure(failure);
}

// AADSTS65001, DelegationDoesNotExist: "The user or administrator hasn't consented to use the
// application with ID X. Send an interactive authorization request for this user and resource."
// (Microsoft Entra authentication and authorization error codes, updated 2026-12-05, read
// 2026-12-12). A refresh of a link that asked for a scope its tenant never consented to got it,
// with the error invalid_grant and the suberror consent_required (run R11, 2026-12-12: the media
// note, section 10).
const CONSENT_MISSING_CODE = 65001;

// A tenant whose tenant admin did not consent to an access the bridge asks for apart, the files' or
// the profile photos', is taken to answer its refresh with that code, which no run has met yet for
// either: UNSUPPORTED, so that the bridge shows the files by their names and the ghosts without a
// photo, while the link's refresh token still serves. Any other refusal of the link's is REFUSED: a
// refusal of such scopes alone must not break the link, and the refresh of the access to its
// chats, which comes first in a pass, tells whether its refresh token still serves.
export function toApartAccessFailure(failure: CallFailure): AdapterResult<never> {
	return failure.kind === 'answered' && failure.errorCodes.includes(CONSENT_MISSING_CODE)
		? { ok: false, failure: 'UNSUPPORTED' }
		: toTokenFailure(failure);
}

// The token endpoint's error says what a refused refresh of the access to a link's chats means:
// Microsoft asks apps to react to it, and warns that those relying on "text or error code numbers
// will be broken over time" (Microsoft Entra authentication and authorization error codes, updated
// 2026-12-05, read 2026-12-13). There, invalid_grant covers a refresh token that is invalid or
// otherwise unusable, for which the client makes a new request to the authorize endpoint, and
// interaction_required asks for the request again, interactively: either way, the link's user
// signs in again. Any other refusal of the link's stays REFUSED.
const SIGN_IN_ERRORS: ReadonlySet<string> = new Set(['invalid_grant', 'interaction_required']);

export function toRefreshFailure(failure: CallFailure): AdapterResult<never> {
	return failure.kind === 'answered' && failure.code !== null && SIGN_IN_ERRORS.has(failure.code)
		? { ok: false, failure: 'SIGN_IN_REQUIRED' }
		: toTokenFailure(failure);
}

// Graph refuses a subscription's creation with 403 Forbidden past a quota of chat message
// subscriptions, 10 per user and 10,000 per organization, the latter shared by all Teams
// subscriptions in the tenant (Change notifications overview, updated 2026-04-07, cited in
// feasibility.md). The page names no error code, and no run has met the quota yet, so any 403 at a
// creation reads as the quota, but one whose words name a licence, which an account without one got,
// with the code ExtensionError (run of T11, 2026-12-30).
export function toSubscriptionCreationFailure(failure: CallFailure): AdapterResult<never> {
	return isForbidden(failure) && !(failure.kind === 'answered' && failure.namesLicence)
		? toForbidden(failure, 'QUOTA_REACHED')
		: toAdapterFailure(failure);
}

// A message sent twice shows twice in the chat: a send that Microsoft failed, or whose answer did
// not come or was unexpected, may have reached it, and is not made again (#9). A throttled send,
// or one that never left the bridge, took no effect.
export function toSendFailure(failure: CallFailure): AdapterResult<never> {
	const mayHaveReached =
		failure.kind === 'unanswered' ||
		failure.kind === 'unexpected' ||
		(failure.kind === 'answered' && failure.status >= 500);
	return mayHaveReached ? { ok: false, failure: 'UNKNOWN' } : toAdapterFailure(failure);
}

function isForbidden(failure: CallFailure): boolean {
	return failure.kind === 'answered' && failure.status === 403;
}

// Create chat's 403 says the account may not open that chat, which no later attempt would change,
// whether a tenant's policy or a consent withholds it: UNSUPPORTED, so that the bridge bot advises
// to start the chat from Teams (#39); no run has met one yet. Graph answers 404 for a user
// principal name that names no one (contract run against Graph, 2026-12-07). Creating a 1:1 again
// gives the same chat (feasibility study, §8.4, E3, and the same run), so a creation may be made
// again. Add member and Remove member name no status for an account Teams does not let change a
// chat's members (updated 2025-07-23, read 2026-12-24): a 403 reads the same, and a 404 says Graph
// holds no such chat, user or membership.
export function toChatCreationFailure(failure: CallFailure): AdapterResult<never> {
	return isForbidden(failure) ? toForbidden(failure, 'UNSUPPORTED') : toAdapterFailure(failure);
}

// Create chat gives an existing chat back for a 1:1 only (updated 2025-12-03, read 2026-12-24): a
// group's creation that Microsoft failed, or whose answer did not come or was unexpected, may have
// opened a chat, as a send may have reached its own, and is not made again: UNKNOWN. A 403 reads as a
// 1:1's.
export function toGroupChatCreationFailure(failure: CallFailure): AdapterResult<never> {
	return isForbidden(failure) ? toForbidden(failure, 'UNSUPPORTED') : toSendFailure(failure);
}
