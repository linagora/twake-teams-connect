import { randomBytes, randomUUID } from 'node:crypto';

import { escapeHtml } from '../../infra/html.js';
import {
	GRAPH_USERS_URL,
	makeHostedContentUrl,
	makeMessageEdit,
	type ChatCreation,
	type ChatMembership,
	type CreationRole,
	type MemberCreation,
	type MessageCreation,
	type MessageEdit,
	type MessageToChange,
	type RawAttachment,
	type ReplyCreation
} from '../graph/protocol.js';
import {
	TOPIC_CHANGE_EVENT_DETAIL,
	isSameTenant,
	type ChangeType,
	type ChatType,
	type ImageContent,
	type MessageBody,
	type Period
} from '../port.js';
import type { Delivery, GraphAnswer, SimulatedGraph } from './graph.js';
import type { SimulatedMicrosoft, SimulatedUser } from './microsoft.js';
import { replaceEntries, replaceItems } from './replace.js';

// Graph gives a system event no sender, and this body (feasibility study, §8.4).
const SYSTEM_EVENT_BODY: MessageBody = { contentType: 'html', content: '<systemEventMessage/>' };

// Graph serves a chat's hosted contents "1 rps per chat" (docs/research/2026-12-06-media-both-ways.md,
// A.2).
const IMAGE_READ_LIMIT_MS = 1_000;

// "When replying with a quote to multiple messages, a maximum of 10 messages can be used for the
// reply." (chatMessage: replyWithQuote, updated 2026-05-12, read 2026-12-07).
export const MAX_QUOTED_MESSAGES = 10;

// An image a member pastes in a message, which the simulator hosts as Teams does.
export interface PastedImage {
	// The hosted content's id, or null for the simulator to make one up.
	readonly id: string | null;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly width: number | null;
	readonly height: number | null;
	// Whether Graph serves it. Developers reported a 400, "Provided hosted content identifier is
	// invalid", for a sticker and for an image Teams holds outside its store (Q&A posts of 2025-03-26
	// and 2025-04-22, read 2026-12-06: the media note, A.1, item 3), a claim no run has checked yet.
	readonly isReadable: boolean;
}

export interface SimulatedHostedContent {
	readonly id: string;
	// The id it had before the last edit that sent its tag back, which Graph served still: the one
	// before that, no more (the run of 2026-12-25 that followed R18, 23:32 Paris time).
	readonly previousId?: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly isReadable: boolean;
}

export interface SimulatedChat {
	readonly id: string;
	readonly chatType: ChatType;
	readonly memberIds: readonly string[];
	// The members whose role in the chat is guest, which only an in-tenant guest takes; any other
	// member, one of another tenant included, is an owner (Create chat, updated 2025-12-03, read
	// 2026-12-24).
	readonly guestIds: readonly string[];
	// A group chat's subject, or null.
	readonly topic: string | null;
}

// A member of a creation as the simulator found them, with the roles the creation gave them.
interface CreationMember {
	readonly user: SimulatedUser;
	readonly roles: readonly CreationRole[];
}

// Who wrote a message, as Graph's from.user gives it.
export interface SimulatedSender {
	readonly id: string;
	readonly tenantId: string;
	readonly displayName: string;
}

// An attachment Graph lists with a message: a reply's quote of another message, or a file, of
// contentType reference, which the attachment names by its URL.
export interface SimulatedAttachment {
	readonly id: string;
	readonly contentType: string;
	readonly content: string | null;
	readonly contentUrl: string | null;
	readonly name: string | null;
}

// A file a member attaches to a message, from their own device unless it says otherwise.
export interface AttachedFile {
	readonly name: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly elsewhere?: FileElsewhere | null;
}

// A file that stands somewhere else than the OneDrive of the member who attaches it, a site for
// example: who made it, null where Teams names nobody, and the accounts that open it, whoever the
// chat holds.
export interface FileElsewhere {
	readonly creatorId: string | null;
	readonly readerIds: readonly string[];
}

// A file the simulator keeps in its sender's OneDrive, as the Teams client does, and the chat whose
// members it is shared with; or one kept elsewhere, with the accounts that open it.
export interface SimulatedFile {
	readonly chatId: string;
	readonly contentType: string;
	readonly bytes: Uint8Array;
	readonly creatorId: string | null;
	readonly readerIds: readonly string[] | null;
}

// What a member's message holds besides its HTML: the images pasted after it, the files attached to
// it, and the messages of the chat it replies to with a quote.
export interface MessageExtras {
	readonly images?: readonly PastedImage[];
	readonly files?: readonly AttachedFile[];
	readonly quotedMessageIds?: readonly string[];
	// How many adaptive cards the message attaches, as an app's message does.
	readonly cards?: number;
	// When its writer sent it, days before as a test may need, or null for now.
	readonly createdAt?: Date | null;
}

// An adaptive card, one of the Bot Framework's attachment types a message may hold (Working with
// Microsoft Teams messaging APIs in Microsoft Graph, updated 2026-05-02, read 2026-12-06:
// docs/research/2026-12-06-media-both-ways.md, A.1, 5).
const ADAPTIVE_CARD = 'application/vnd.microsoft.card.adaptive';

export interface SimulatedMessage {
	readonly id: string;
	readonly chatId: string;
	readonly from: SimulatedSender | null;
	readonly body: MessageBody;
	// The images the body shows, which Graph serves apart.
	readonly hostedContents: readonly SimulatedHostedContent[];
	readonly attachments: readonly SimulatedAttachment[];
	readonly reactions: readonly SimulatedReaction[];
	// What a system event reports, such as membersAddedEventMessageDetail; null for a message.
	readonly eventDetail: string | null;
	readonly createdAt: Date;
	readonly lastModifiedAt: Date;
	readonly deletedAt: Date | null;
	readonly lastEditedAt: Date | null;
}

// What Graph serves of a message: a deleted one, read again, had an empty body and no attachment
// (run R16, 2026-12-13), its pasted images going with its body.
function makeServedMessage(message: SimulatedMessage): SimulatedMessage {
	if (message.deletedAt === null) return message;
	return {
		...message,
		body: { ...message.body, content: '' },
		hostedContents: [],
		attachments: []
	};
}

// A reaction set on a message, as Graph lists it: its type, who set it, and when.
export interface SimulatedReaction {
	readonly reactionType: string;
	readonly user: SimulatedSender;
	readonly createdAt: Date;
}

export interface ChatWithLastMessage {
	readonly chat: SimulatedChat;
	readonly lastMessage: SimulatedMessage | null;
}

export interface PostedMessage {
	readonly message: SimulatedMessage;
	readonly deliveries: readonly Delivery[];
}

export interface CreatedChat {
	readonly chat: SimulatedChat;
	// The system event of the chat's creation, which Teams adds and the subscriptions report.
	readonly creation: PostedMessage;
}

export interface ChatWithMembers {
	readonly chat: SimulatedChat;
	readonly members: readonly SimulatedUser[];
}

// A Graph read of chats, under the port's operation that made it, for tests to check that the
// bridge reads only what a notification names, or catches up when it may have lost some, and which
// link it reads through. Listing a user's chats names no chat; an access token the simulator never
// issued names no account.
export interface SimulatedRead {
	readonly operation:
		| 'readMessage'
		| 'readImage'
		| 'readFile'
		| 'findFile'
		| 'readUserPhoto'
		| 'listMembers'
		| 'listChatsSince'
		| 'listMessagesModified'
		| 'listRecentMessages';
	readonly chatId: string | null;
	readonly messageId: string | null;
	readonly accountId: string | null;
}

// What Teams holds of its chats, which outlasts the bridge's process when the simulator keeps a
// state file, with the reads tests check.
export interface ChatsState {
	readonly chats: ReadonlyMap<string, SimulatedChat>;
	readonly messages: ReadonlyMap<string, readonly SimulatedMessage[]>;
	readonly reads: readonly SimulatedRead[];
	readonly imageReads: ReadonlyMap<string, number>;
	readonly files: ReadonlyMap<string, SimulatedFile>;
	readonly lastMessageId: number;
}

// Teams chats as the simulator plays them, in memory: their members and their messages. Each
// message, system events included, is notified to the subscriptions of the chat's members.
export class SimulatedChats {
	readonly #microsoft: SimulatedMicrosoft;
	readonly #graph: SimulatedGraph;
	readonly #chats = new Map<string, SimulatedChat>();
	// The accounts removed from each group chat, until they are added back: Graph serves them the
	// chat and its members, and refuses them its messages (run of 2026-12-25, docs/test-report.md).
	readonly #formerMemberIds = new Map<string, ReadonlySet<string>>();
	readonly #messages = new Map<string, SimulatedMessage[]>();
	readonly #reads: SimulatedRead[] = [];
	// When each chat's images were last read.
	readonly #imageReads = new Map<string, number>();
	// The files members attached, by their URL.
	readonly #files = new Map<string, SimulatedFile>();
	// The reactions a read lists of the messages a test holds, by chat and message: what a test
	// scripts, left out of the state a stop keeps.
	readonly #heldListings = new Map<string, readonly SimulatedReaction[]>();
	#lastMessageId = 0;

	constructor(microsoft: SimulatedMicrosoft, graph: SimulatedGraph) {
		this.#microsoft = microsoft;
		this.#graph = graph;
	}

	// A 1:1 holds two members and no topic, which Get chat's example gives as null (updated
	// 2026-06-19, read 2026-12-12), and its id has the form Graph gave in the run, with both members'
	// ids; a group's ends in @thread.v2 (feasibility study, §8.4). The members take the role guest
	// when they are guest accounts, unless the maker names who does.
	async createChat(
		chatType: ChatType,
		memberIds: readonly string[],
		topic: string | null = null,
		createdAt: Date | null = null,
		guestIds: readonly string[] | null = null
	): Promise<CreatedChat | null> {
		if (
			memberIds.length === 0 ||
			new Set(memberIds).size !== memberIds.length ||
			memberIds.some((id) => this.#microsoft.findUserById(id) === null) ||
			(chatType === 'oneOnOne' && (memberIds.length !== 2 || topic !== null))
		) {
			return null;
		}
		const id =
			chatType === 'oneOnOne'
				? `19:${memberIds.join('_')}@unq.gbl.spaces`
				: `19:${randomBytes(16).toString('hex')}@thread.v2`;
		if (this.#chats.has(id)) return null;
		const chat = {
			id,
			chatType,
			memberIds: [...memberIds],
			guestIds: guestIds === null ? this.#findGuestIds(memberIds) : [...guestIds],
			topic
		};
		this.#chats.set(id, chat);
		this.#messages.set(id, []);
		const creation = await this.#post(
			chat,
			null,
			hostNothing(SYSTEM_EVENT_BODY),
			'membersAddedEventMessageDetail',
			[],
			createdAt
		);
		return { chat, creation };
	}

	// POST /chats by the access token's account. The page asks that each member, its creator
	// included, be listed, and take the role owner, or guest for an in-tenant guest; an existing 1:1
	// comes back (Create chat, updated 2025-12-03, read 2026-12-06; feasibility study, E3). For a
	// user it does not find, the simulator answers 404, as Graph did in the contract run of
	// 2026-12-07; the page names no status for a body that breaks those rules, for which the
	// simulator answers 400.
	async createChatAs(
		accessToken: string,
		creation: ChatCreation
	): Promise<GraphAnswer<SimulatedChat>> {
		await this.#microsoft.waitToAnswer();
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const account = caller.user;
		const members = this.#findCreationMembers(account, creation.members);
		if (members === null) return { status: 404 };
		if (creation.chatType === 'group') return this.#createGroupChat(account, members);
		const [first, second, ...others] = members;
		if (
			first === undefined ||
			second === undefined ||
			others.length > 0 ||
			first.user.id === second.user.id ||
			(first.user.id !== account.id && second.user.id !== account.id) ||
			members.some(({ user, roles }) => !hasCreationRole(account.tenantId, user, roles))
		) {
			return { status: 400 };
		}
		const existing = this.#findOneOnOne(first.user.id, second.user.id);
		if (existing !== null) return { status: 201, value: existing };
		const created = await this.createChat('oneOnOne', [first.user.id, second.user.id]);
		return created === null ? { status: 400 } : { status: 201, value: created.chat };
	}

	// Create chat gives an existing chat back for a 1:1 only (updated 2025-12-03, read 2026-12-24),
	// so that a group's creation opens a chat at each call. Its members are the creator, who must be
	// listed, and at least one other: a group of two is accepted (feasibility study, §8.4).
	async #createGroupChat(
		account: SimulatedUser,
		members: readonly CreationMember[]
	): Promise<GraphAnswer<SimulatedChat>> {
		const ids = members.map(({ user }) => user.id);
		if (
			ids.length < 2 ||
			!ids.includes(account.id) ||
			members.some(({ user, roles }) => !hasCreationRole(account.tenantId, user, roles))
		) {
			return { status: 400 };
		}
		const guestIds = members.flatMap(({ user, roles }) =>
			roles.includes('guest') ? [user.id] : []
		);
		const created = await this.createChat('group', ids, null, null, guestIds);
		return created === null ? { status: 400 } : { status: 201, value: created.chat };
	}

	// POST /chats/{chat-id}/members by the access token's account: "a 201 Created response code and
	// a Location header", with no body, whose member takes the role hasCreationRole gives (Add member
	// to a chat, updated 2025-07-23, read 2026-12-24). Teams posts the system event of the addition.
	// The page names no status for a 1:1, whose members the simulator holds fixed, for a user who is a
	// member already, or for a body that breaks the rules: the simulator answers 400 to each.
	async addMemberAs(
		accessToken: string,
		chatId: string,
		addition: MemberCreation
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findChatAsMember(accessToken, chatId);
		if (!('chat' in found)) return found;
		const user = this.#findMemberUser(found.user.tenantId, addition);
		if (user === null) return { status: 404 };
		if (!hasCreationRole(found.user.tenantId, user, addition.roles)) return { status: 400 };
		const guestIds = addition.roles.includes('guest') ? [user.id] : [];
		const changed = await this.changeMembers(chatId, { added: [user.id], removed: [], guestIds });
		return changed === null ? { status: 400 } : { status: 201, value: null };
	}

	// The memberships of a chat, as List members gives them to a member of the chat: each with an
	// opaque id, "must be treated as opaque strings" (List members of a chat, updated 2026-06-19,
	// read 2026-12-24).
	async listMemberships(
		accessToken: string,
		chatId: string
	): Promise<GraphAnswer<readonly ChatMembership[]>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findChatAsMember(accessToken, chatId);
		if (!('chat' in found)) return found;
		return { status: 200, value: this.#makeMemberships(found.chat) };
	}

	// DELETE /chats/{chat-id}/members/{membership-id} by the access token's account: "a 204 No
	// Content", and the system event of the removal (Remove member from a chat, updated 2025-07-23,
	// read 2026-12-24). A membership the chat does not hold is a 404; the page names no status for a
	// 1:1, for which the simulator answers 400. A member whose role is guest removes nobody from a
	// group: Graph answered 403 to one in the run of 2026-12-24, which no page says.
	async removeMemberAs(
		accessToken: string,
		chatId: string,
		membershipId: string
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findChatAsMember(accessToken, chatId);
		if (!('chat' in found)) return found;
		const membership = this.#makeMemberships(found.chat).find(
			(one) => one.membershipId === membershipId
		);
		if (membership === undefined) return { status: 404 };
		if (found.chat.chatType === 'group' && found.chat.guestIds.includes(found.user.id)) {
			return { status: 403 };
		}
		const changed = await this.changeMembers(chatId, {
			added: [],
			removed: [membership.user.teamsUserId],
			guestIds: null
		});
		return changed === null ? { status: 400 } : { status: 204, value: null };
	}

	// A member writes, as the Teams client does: in HTML, followed by the images pasted in it and the
	// files attached to it, and in reply to the messages of the chat it quotes, if any. A reply's
	// body names each quoted message in an attachment tag before its text (chatMessage:
	// replyWithQuote, updated 2026-05-12, read 2026-12-07:
	// docs/research/2026-12-07-beyond-plain-text.md, A.3); a message names each file it attaches in
	// one after its text (run R3, 2026-12-12), and each card it attaches after them, as a member may
	// share a card an app made (the simulator's assumption on the tag's place).
	async postMessage(
		chatId: string,
		senderId: string,
		html: string,
		{
			images = [],
			files = [],
			quotedMessageIds = [],
			cards = 0,
			createdAt = null
		}: MessageExtras = {}
	): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const sender = this.#microsoft.findUserById(senderId);
		if (chat === undefined || sender === null || !chat.memberIds.includes(senderId)) return null;
		const references = this.#findQuotes(chatId, quotedMessageIds);
		if (references === null) return null;
		const attached = files.map((file) => this.#keepFile(chatId, senderId, file));
		const cardAttachments = Array.from({ length: cards }, (): SimulatedAttachment => ({
			id: randomUUID(),
			contentType: ADAPTIVE_CARD,
			content: '{"type":"AdaptiveCard","version":"1.4"}',
			contentUrl: null,
			name: null
		}));
		const body: MessageBody = {
			contentType: 'html',
			content:
				makeQuoteTags(references) +
				html +
				makeFileTags(attached) +
				makeAttachmentTags(cardAttachments, ADAPTIVE_CARD)
		};
		return this.#post(
			chat,
			toSender(sender),
			(hostChatId, messageId) => hostImages(hostChatId, messageId, body, images),
			null,
			[...references, ...attached, ...cardAttachments],
			createdAt
		);
	}

	// The writer changes a message, and Graph notifies it again, as updated: a message with a pasted
	// image was notified created, read then with no hosted image in it, then twice updated within
	// two seconds (development platform run, 2026-12-07); the files given join the ones it attaches.
	async updateMessage(
		chatId: string,
		messageId: string,
		html: string,
		images: readonly PastedImage[] = [],
		files: readonly AttachedFile[] = []
	): Promise<PostedMessage | null> {
		// A message keeps its quotes and its files, in its attachments and its body alike.
		return this.#replaceMessage(chatId, messageId, null, (message) => {
			const attached = files.map((file) => this.#keepFile(chatId, message.from?.id ?? '', file));
			const attachments = [...message.attachments, ...attached];
			return {
				...message,
				attachments,
				...hostImages(
					chatId,
					messageId,
					{
						contentType: 'html',
						content: makeQuoteTags(attachments) + html + makeFileTags(attachments)
					},
					images
				)
			};
		});
	}

	// A member of the chat reacts to one of its messages, as the Teams client does, once per type,
	// and the simulator notifies the message again, as updated: a subscription hears "reactions to
	// them" (chatMessage, updated 2026-08-05, read 2026-12-07), and that Graph notifies them as
	// updated is inferred (docs/research/2026-12-07-beyond-plain-text.md, A.5), which run R17 checks.
	async addReaction(
		chatId: string,
		messageId: string,
		userId: string,
		reactionType: string
	): Promise<PostedMessage | null> {
		const user = this.#microsoft.findUserById(userId);
		if (user === null) return null;
		return this.#changeReactions(chatId, messageId, userId, (reactions) =>
			reactions.some((reaction) => isReactionOf(reaction, userId, reactionType))
				? reactions
				: [...reactions, { reactionType, user: toSender(user), createdAt: new Date() }]
		);
	}

	// POST /chats/{chat-id}/messages/{message-id}/setReaction and unsetReaction, for a member of the
	// chat: the access token's account sets its reaction, once per type, or takes it back, and the
	// simulator notifies the message as updated; both answer 204 No Content (chatMessage: setReaction and
	// unsetReaction, updated 2024-11-27 and 2024-11-23, read 2026-12-07). The pages name no answer
	// for a message the chat does not hold, for which the simulator answers 404.
	async setReactionAs(
		accessToken: string,
		chatId: string,
		messageId: string,
		reactionType: string
	): Promise<GraphAnswer<null>> {
		return this.#reactAs(accessToken, chatId, (userId) =>
			this.addReaction(chatId, messageId, userId, reactionType)
		);
	}

	async unsetReactionAs(
		accessToken: string,
		chatId: string,
		messageId: string,
		reactionType: string
	): Promise<GraphAnswer<null>> {
		return this.#reactAs(accessToken, chatId, (userId) =>
			this.removeReaction(chatId, messageId, userId, reactionType)
		);
	}

	async #reactAs(
		accessToken: string,
		chatId: string,
		change: (userId: string) => Promise<PostedMessage | null>
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const changed = await change(found.user.id);
		return changed === null ? { status: 404 } : { status: 204, value: null };
	}

	// PATCH /chats/{chat-id}/messages/{message-id}, for the account that wrote the message, with an
	// access token that carries EDIT_SCOPES: the message's body and attachments become what the
	// request sends, as run R18 (2026-12-25) saw Graph do: a reply kept its quote only when the edit
	// sent back its tag and its attachments, and a message kept an image only when the edit sent
	// the image's tag back, which gave the image another hosted content id (renewHostedContents).
	// The answer is 204 No Content (Update chatMessage, updated 2026-04-03, read 2026-12-25), and 403
	// Forbidden, whose code is the same, for a message of another member and for a message deleted
	// (run R18). The simulator notifies the message as updated, and sets when it was edited.
	async editMessageAs(
		accessToken: string,
		chatId: string,
		messageId: string,
		edit: MessageEdit
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findOwnMessage(accessToken, chatId, messageId);
		if (!('message' in found)) return found;
		if (found.message.deletedAt !== null) return { status: 403 };
		await this.#replaceMessage(chatId, messageId, found.user.id, (message) =>
			applyEdit(message, edit)
		);
		return { status: 204, value: null };
	}

	// What an application other than the bridge does when it edits a message through Graph: the new
	// text, around the quote, the attachments and the images' tags as it read them, which gives each
	// image another id, as the edit the bridge makes does. A test plays it to see the bridge meet what
	// it did not make itself: the notification of such an edit comes as updated, with the images under
	// their new ids. Null for a message the simulator does not hold.
	async patchMessage(
		chatId: string,
		messageId: string,
		text: string
	): Promise<PostedMessage | null> {
		const message = this.#findMessage(chatId, messageId);
		if (message === null) return null;
		const edit = makeMessageEdit(toMessageToChange(message), text);
		return this.#replaceMessage(chatId, messageId, null, (current) => applyEdit(current, edit));
	}

	// POST /users/{user-id}/chats/{chat-id}/messages/{message-id}/softDelete, for the account that
	// wrote the message, with an access token that carries EDIT_SCOPES: the message keeps its place,
	// with the time it was deleted, and Graph notifies it as deleted. A second deletion answers 204
	// too (run R18, 2026-12-25), and the page names no other answer (chatMessage: softDelete, updated
	// 2025-07-23, read 2026-12-25): the simulator answers 403 for a message of another member, as an
	// edit of one.
	async softDeleteAs(
		accessToken: string,
		chatId: string,
		messageId: string
	): Promise<GraphAnswer<null>> {
		await this.#microsoft.waitToAnswer();
		const found = this.#findOwnMessage(accessToken, chatId, messageId);
		if (!('message' in found)) return found;
		if (found.message.deletedAt !== null) return { status: 204, value: null };
		await this.deleteMessage(chatId, messageId);
		return { status: 204, value: null };
	}

	// The message of the chat that the account wrote, for an access token that may edit and delete.
	// An account without that permission, or one that did not write the message, is refused.
	#findOwnMessage(
		accessToken: string,
		chatId: string,
		messageId: string
	):
		| { readonly message: SimulatedMessage; readonly user: SimulatedUser }
		| { readonly status: 401 | 403 | 404 } {
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const message = this.#findMessage(chatId, messageId);
		if (message === null) return { status: 404 };
		const isOwn = message.from?.id === found.user.id;
		if (!this.#microsoft.hasEditAccess(accessToken) || !isOwn) return { status: 403 };
		return { message, user: found.user };
	}

	// The member takes the reaction back, and the simulator notifies the message again, as updated.
	async removeReaction(
		chatId: string,
		messageId: string,
		userId: string,
		reactionType: string
	): Promise<PostedMessage | null> {
		return this.#changeReactions(chatId, messageId, userId, (reactions) =>
			reactions.filter((reaction) => !isReactionOf(reaction, userId, reactionType))
		);
	}

	// The writer deletes the message, and Graph notifies it as deleted; the writer undoes the
	// deletion, and Graph notifies it as updated (run R16, 2026-12-13,
	// docs/research/2026-12-07-beyond-plain-text.md). That the undone message comes back whole, as the
	// simulator serves it, is a hypothesis: the run did not read it again.
	async deleteMessage(chatId: string, messageId: string): Promise<PostedMessage | null> {
		return this.#replaceMessage(
			chatId,
			messageId,
			null,
			(message) => ({ ...message, deletedAt: new Date() }),
			'deleted'
		);
	}

	async undoMessageDeletion(chatId: string, messageId: string): Promise<PostedMessage | null> {
		return this.#replaceMessage(chatId, messageId, null, (message) => ({
			...message,
			deletedAt: null
		}));
	}

	// The retention rule of an organization of the chat erases the message, for everyone in it (Messages
	// unexpectedly deleted by retention policies, updated 2026-11-09, read 2026-12-31): Teams serves and
	// lists it no more, and Graph notifies it as deleted. No Microsoft page tells what Graph does then,
	// and no run saw it yet (#574): a test loses the notification for a Graph that tells nothing.
	async eraseMessage(chatId: string, messageId: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const messages = this.#messages.get(chatId);
		const message = this.#findMessage(chatId, messageId);
		if (chat === undefined || messages === undefined || message === null) return null;
		messages.splice(messages.indexOf(message), 1);
		const deliveries = await this.#graph.notifyMessage(
			chat.memberIds,
			chatId,
			messageId,
			'deleted'
		);
		return { message, deliveries };
	}

	// The writer edits the message's text, which sets when it was edited (chatMessage, read
	// 2026-12-07); that Graph then serves the new body and notifies the edit as updated is inferred
	// (docs/research/2026-12-07-beyond-plain-text.md). The images and files stay as they were. What
	// the Teams client writes is HTML (feasibility study, §8.4, run of 2026-11-14), whatever the body
	// of a message sent through Graph, which is text (MessageBody); that an edit writes HTML too is
	// inferred, no run edited a message.
	async editMessage(
		chatId: string,
		messageId: string,
		html: string
	): Promise<PostedMessage | null> {
		return this.#replaceMessage(chatId, messageId, null, (message) => ({
			...message,
			body: { contentType: 'html', content: html },
			lastEditedAt: new Date()
		}));
	}

	async postSystemEvent(chatId: string, eventDetail: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return null;
		return this.#post(chat, null, hostNothing(SYSTEM_EVENT_BODY), eventDetail);
	}

	// Someone adds members to a group chat, or removes them: Teams posts a system event of
	// membersAddedEventMessageDetail or membersDeletedEventMessageDetail (eventMessageDetail,
	// updated 2024-11-21, read 2026-12-13), which the chat's members after the change are notified
	// of, and the members removed too: Graph notified the subscription of the guest account removed
	// from a group chat of its own removal, and refused the account the read of that message, which
	// the simulator refuses it, as it refuses an account out of the chat any message of it (run of
	// 2026-12-24, 18:30 UTC, docs/test-report.md). Null for a 1:1, an unknown user, a member added
	// twice, a stranger removed, or members added and removed at once, which two events tell. An
	// added member takes the role guest when they are a guest account, unless the change names the
	// added who do.
	async changeMembers(
		chatId: string,
		change: {
			readonly added: readonly string[];
			readonly removed: readonly string[];
			readonly guestIds: readonly string[] | null;
		}
	): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const { added, removed } = change;
		if (
			chat?.chatType !== 'group' ||
			added.length > 0 === removed.length > 0 ||
			added.some(
				(id) => chat.memberIds.includes(id) || this.#microsoft.findUserById(id) === null
			) ||
			removed.some((id) => !chat.memberIds.includes(id))
		) {
			return null;
		}
		const changed = {
			...chat,
			memberIds: [...chat.memberIds.filter((id) => !removed.includes(id)), ...added],
			guestIds: [
				...chat.guestIds.filter((id) => !removed.includes(id)),
				...(change.guestIds ?? this.#findGuestIds(added))
			]
		};
		this.#chats.set(chatId, changed);
		this.#formerMemberIds.set(
			chatId,
			new Set(
				[...(this.#formerMemberIds.get(chatId) ?? []), ...removed].filter(
					(id) => !added.includes(id)
				)
			)
		);
		const eventDetail =
			added.length > 0 ? 'membersAddedEventMessageDetail' : 'membersDeletedEventMessageDetail';
		return this.#post(
			changed,
			null,
			hostNothing(SYSTEM_EVENT_BODY),
			eventDetail,
			[],
			null,
			removed
		);
	}

	// A member changes a group chat's topic, or takes it away with null: Teams posts a system event of
	// chatRenamedEventMessageDetail, "generated when a group or a meeting chat topic is updated"
	// (updated 2024-12-06, read 2026-12-24), which the chat's members are notified of, as the
	// feasibility study's run saw it for a group's naming (§8.4). Update chat's topic "can only be set
	// for a chat with a chatType value of group" (updated 2025-07-23, read 2026-12-24), so a 1:1 and
	// an unknown chat give null. That Teams posts the event when a topic is taken away is the
	// simulator's assumption: no page or run says it.
	async changeTopic(chatId: string, topic: string | null): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		if (chat?.chatType !== 'group') return null;
		const changed = { ...chat, topic };
		this.#chats.set(chatId, changed);
		return this.#post(changed, null, hostNothing(SYSTEM_EVENT_BODY), TOPIC_CHANGE_EVENT_DETAIL);
	}

	// The chats the user is a member of, for tests to find a chat the bridge created.
	listChatsOf(userId: string): readonly SimulatedChat[] {
		return [...this.#chats.values()].filter((chat) => chat.memberIds.includes(userId));
	}

	// The chat's messages, oldest first, as tests see them, whoever asks.
	findChatMessages(chatId: string): readonly SimulatedMessage[] | null {
		return this.#messages.get(chatId) ?? null;
	}

	// Notifies a message again, as Graph does when a notification went unanswered.
	async repeatNotification(chatId: string, messageId: string): Promise<Delivery[] | null> {
		const chat = this.#chats.get(chatId);
		if (chat === undefined || this.#findMessage(chatId, messageId) === null) return null;
		return this.#graph.notifyMessage(chat.memberIds, chatId, messageId);
	}

	// Teams lists the reactions of the message as they are now, but for the held ones, which a read
	// lists as they were when the hold began, until it is released: a read that comes just after a
	// reaction was set, which Teams may not list yet. The pages say nothing of how soon a read lists
	// a change, and no run showed a read that does not (#428). False for a message the chat does not
	// hold.
	holdReactionsListing(chatId: string, messageId: string): boolean {
		const message = this.#findMessage(chatId, messageId);
		if (message === null) return false;
		this.#heldListings.set(makeListingKey(chatId, messageId), message.reactions);
		return true;
	}

	releaseReactionsListing(chatId: string, messageId: string): void {
		this.#heldListings.delete(makeListingKey(chatId, messageId));
	}

	// GET /chats/{chat-id}/messages/{message-id}, for a member of the chat.
	async readMessage(
		accessToken: string,
		chatId: string,
		messageId: string
	): Promise<GraphAnswer<SimulatedMessage>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'readMessage', chatId, messageId);
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const message = this.#findMessage(chatId, messageId);
		if (message === null) return { status: 404 };
		const served = makeServedMessage(message);
		const held = this.#heldListings.get(makeListingKey(chatId, messageId));
		return { status: 200, value: held === undefined ? served : { ...served, reactions: held } };
	}

	// GET /chats/{chat-id}/messages/{message-id}/hostedContents/{id}/$value, for a member of the
	// chat: a read that comes sooner than Graph's limit after the chat's last one gets 429.
	async readHostedContent(
		accessToken: string,
		chatId: string,
		messageId: string,
		imageId: string
	): Promise<GraphAnswer<SimulatedHostedContent>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'readImage', chatId, messageId);
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const now = Date.now();
		const lastRead = this.#imageReads.get(chatId);
		this.#imageReads.set(chatId, now);
		if (lastRead !== undefined && now - lastRead < IMAGE_READ_LIMIT_MS) return { status: 429 };
		const content = this.#findMessage(chatId, messageId)?.hostedContents.find(
			({ id, previousId }) => id === imageId || previousId === imageId
		);
		if (content === undefined) return { status: 404 };
		return content.isReadable ? { status: 200, value: content } : { status: 400 };
	}

	// GET /shares/{share-id}/driveItem/content, by the file's URL, for an account whose access reads
	// files and who opens the file: a member of the chat it was attached in, or one of those who open
	// a file kept elsewhere. GET /shares/{share-id}/driveItem answers the same accounts.
	async readFile(
		accessToken: string,
		location: string,
		operation: 'readFile' | 'findFile' = 'readFile'
	): Promise<GraphAnswer<SimulatedFile>> {
		await this.#microsoft.waitToAnswer();
		const file = this.#files.get(location);
		this.#recordRead(accessToken, operation, file?.chatId ?? null, null);
		const user = this.#microsoft.findAccount(accessToken);
		if (user === null) return { status: 401 };
		if (!this.#microsoft.hasFileAccess(accessToken)) return { status: 403 };
		if (file === undefined) return { status: 404 };
		const readerIds = file.readerIds ?? this.#chats.get(file.chatId)?.memberIds ?? [];
		return readerIds.includes(user.id) ? { status: 200, value: file } : { status: 403 };
	}

	// GET /users/{id}/photo/$value. Graph answered 403 ForbiddenByPolicy to a guest account's access
	// without User.ReadBasic.All, and 404 ImageNotFound with it for a member without a photo (run R12,
	// 2026-12-13 and 2026-12-14). A user of another tenant than the access token's account is taken
	// to be out of its directory, 404, which no run checked.
	async readPhoto(accessToken: string, userId: string): Promise<GraphAnswer<ImageContent>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'readUserPhoto', null, null);
		const account = this.#microsoft.findAccount(accessToken);
		if (account === null) return { status: 401 };
		if (!this.#microsoft.hasPhotoAccess(accessToken)) return { status: 403 };
		const user = this.#microsoft.findUserById(userId);
		const photo = this.#microsoft.findPhoto(userId);
		if (user?.tenantId !== account.tenantId || photo === null) return { status: 404 };
		return { status: 200, value: photo };
	}

	// POST /chats/{chat-id}/messages, for a member of the chat: the message comes from the access
	// token's account, and is notified like any other. Graph answers a send in a chat that does not
	// exist 404, and an account outside the chat 403 (contract run, 2026-12-06). The answer's delay
	// comes after the message is held and notified, so that tests can make the bridge meet the
	// notification of its own send before the answer: whether Graph ever does so is not known.
	async sendMessage(
		accessToken: string,
		chatId: string,
		creation: MessageCreation
	): Promise<GraphAnswer<SimulatedMessage>> {
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) {
			await this.#microsoft.waitToAnswer();
			return found;
		}
		const sender = toSender(found.user);
		const posted = await this.#post(found.chat, sender, hostSentContents(creation), null);
		await this.#microsoft.waitToAnswer();
		return { status: 201, value: posted.message };
	}

	// POST /chats/{chat-id}/messages/replyWithQuote, for a member of the chat: the reply comes from the
	// access token's account, holds a messageReference attachment for each quoted message, and its
	// HTML body names each before the text, as the page's answer shows (chatMessage: replyWithQuote,
	// updated 2026-05-12, read 2026-12-07), which allows 10 at most. The page names no answer for a
	// reply that quotes none, for which the simulator answers 400, nor for a quoted id the chat does
	// not hold, for which it answers 404, as for a message it does not find. A plain text body goes
	// into the HTML as written.
	async replyWithQuote(
		accessToken: string,
		chatId: string,
		creation: ReplyCreation
	): Promise<GraphAnswer<SimulatedMessage>> {
		const found = this.#findAccountInChat(accessToken, chatId);
		const answer = async (status: 400 | 401 | 403 | 404): Promise<GraphAnswer<never>> => {
			await this.#microsoft.waitToAnswer();
			return { status };
		};
		if (!('chat' in found)) return answer(found.status);
		const { messageIds, replyMessage } = creation;
		if (messageIds.length === 0 || messageIds.length > MAX_QUOTED_MESSAGES) return answer(400);
		const references = this.#findQuotes(chatId, messageIds);
		if (references === null) return answer(404);
		const { body } = replyMessage;
		const html = body.contentType === 'html' ? body.content : escapeHtml(body.content);
		const content = makeQuoteTags(references) + html;
		const posted = await this.#post(
			found.chat,
			toSender(found.user),
			hostNothing({ contentType: 'html', content }),
			null,
			references
		);
		await this.#microsoft.waitToAnswer();
		return { status: 201, value: posted.message };
	}

	// The chat with its members, for a member of the chat and for an account removed from it, which
	// Graph served both, the list without the account, two seconds after its removal and forty after
	// (run of 2026-12-25, docs/test-report.md), where it refused it the chat's messages with 403.
	// Graph answers an account that never was in the chat 404 here (contract run, 2026-12-06).
	async readChat(accessToken: string, chatId: string): Promise<GraphAnswer<ChatWithMembers>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'listMembers', chatId, null);
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const found = this.#findAccountInChat(accessToken, chatId);
		if ('chat' in found) return this.#serveChat(found.chat);
		const former = this.#findChatOfFormerMember(accessToken, chatId);
		if (former !== null) return this.#serveChat(former);
		return found.status === 403 ? { status: 404 } : found;
	}

	// The chat with its members as they are now.
	#serveChat(chat: SimulatedChat): GraphAnswer<ChatWithMembers> {
		const members = chat.memberIds.flatMap((id) => {
			const user = this.#microsoft.findUserById(id);
			return user === null ? [] : [user];
		});
		return { status: 200, value: { chat, members } };
	}

	// The chat an account was removed from, which it has not been added back to.
	#findChatOfFormerMember(accessToken: string, chatId: string): SimulatedChat | null {
		const user = this.#microsoft.findAccount(accessToken);
		const chat = this.#chats.get(chatId);
		if (user === null || chat === undefined) return null;
		return this.#formerMemberIds.get(chatId)?.has(user.id) === true ? chat : null;
	}

	// GET /me/chats with each chat's last message, newest first, as Graph sorts them on
	// lastMessagePreview/createdDateTime (List chats, updated 2026-04-13, read 2026-12-05). A
	// simulated chat holds at least the system event of its creation, until its messages are erased:
	// where Graph lists it then is not documented.
	async listChats(accessToken: string): Promise<GraphAnswer<readonly ChatWithLastMessage[]>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'listChatsSince', null, null);
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const { user } = caller;
		const listed = [...this.#chats.values()]
			.filter((chat) => chat.memberIds.includes(user.id))
			.map((chat) => ({ chat, lastMessage: this.#messages.get(chat.id)?.at(-1) ?? null }));
		const lastAt = ({ lastMessage }: ChatWithLastMessage): number =>
			lastMessage?.createdAt.getTime() ?? 0;
		return { status: 200, value: listed.sort((a, b) => lastAt(b) - lastAt(a)) };
	}

	// GET /chats/{chat-id}/messages filtered on lastModifiedDateTime with gt and lt, newest first,
	// for a member of the chat (List messages in a chat, updated 2025-07-23, read 2026-12-05).
	async listMessages(
		accessToken: string,
		chatId: string,
		period: Period
	): Promise<GraphAnswer<readonly SimulatedMessage[]>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'listMessagesModified', chatId, null);
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const messages = (this.#messages.get(chatId) ?? []).filter(
			({ lastModifiedAt }) => lastModifiedAt > period.after && lastModifiedAt < period.before
		);
		return { status: 200, value: messages.reverse().map(makeServedMessage) };
	}

	// GET /chats/{chat-id}/messages filtered on createdDateTime with lt, newest first, one page of
	// at most count, for a member of the chat (List messages in a chat, updated 2025-07-23, read
	// 2026-12-07).
	async listRecentMessages(
		accessToken: string,
		chatId: string,
		before: Date,
		count: number
	): Promise<GraphAnswer<readonly SimulatedMessage[]>> {
		await this.#microsoft.waitToAnswer();
		this.#recordRead(accessToken, 'listRecentMessages', chatId, null);
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const messages = (this.#messages.get(chatId) ?? []).filter(
			({ createdAt }) => createdAt < before
		);
		return { status: 200, value: messages.reverse().slice(0, count).map(makeServedMessage) };
	}

	// A read joins the list tests check, with the account whose access token made it.
	#recordRead(
		accessToken: string,
		operation: SimulatedRead['operation'],
		chatId: string | null,
		messageId: string | null
	): void {
		const accountId = this.#microsoft.findAccount(accessToken)?.id ?? null;
		this.#reads.push({ operation, chatId, messageId, accountId });
	}

	listReads(): readonly SimulatedRead[] {
		return [...this.#reads];
	}

	getState(): ChatsState {
		return {
			chats: this.#chats,
			messages: this.#messages,
			reads: this.#reads,
			imageReads: this.#imageReads,
			files: this.#files,
			lastMessageId: this.#lastMessageId
		};
	}

	restoreState(state: ChatsState): void {
		replaceEntries(this.#chats, state.chats);
		// Each chat's messages grow as members write.
		replaceEntries(
			this.#messages,
			new Map([...state.messages].map(([chatId, messages]) => [chatId, [...messages]]))
		);
		replaceItems(this.#reads, state.reads);
		replaceEntries(this.#imageReads, state.imageReads);
		replaceEntries(this.#files, state.files);
		this.#lastMessageId = state.lastMessageId;
	}

	#findAccountInChat(
		accessToken: string,
		chatId: string
	):
		| { readonly chat: SimulatedChat; readonly user: SimulatedUser }
		| { readonly status: 401 | 403 | 404 } {
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const { user } = caller;
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return { status: 404 };
		if (!chat.memberIds.includes(user.id)) return { status: 403 };
		return { chat, user };
	}

	// The chat and the account that is in it. An account outside a chat does not find it to change
	// or list its members, as Graph answered to List members in the contract run of 2026-12-06: 404,
	// where a read or a send meets a 403.
	#findChatAsMember(
		accessToken: string,
		chatId: string
	):
		| { readonly chat: SimulatedChat; readonly user: SimulatedUser }
		| { readonly status: 401 | 403 | 404 } {
		const caller = this.#microsoft.findTeamsCaller(accessToken);
		if (!('user' in caller)) return caller;
		const found = this.#findAccountInChat(accessToken, chatId);
		if ('chat' in found) return found;
		return { status: found.status === 403 ? 404 : found.status };
	}

	// A binding names a user of Graph's users by id, or by user principal name in the tenant.
	#findBoundUser(tenantId: string, binding: string): SimulatedUser | null {
		const prefix = `${GRAPH_USERS_URL}('`;
		if (!binding.startsWith(prefix) || !binding.endsWith("')")) return null;
		const reference = binding.slice(prefix.length, -2).replaceAll("''", "'");
		const byId = this.#microsoft.findUserById(reference);
		if (byId !== null) return isSameTenant(byId.tenantId, tenantId) ? byId : null;
		return this.#microsoft.findUserByPrincipalName(tenantId, reference);
	}

	// A member names the user in the account's tenant, unless it carries the tenant of another, as
	// Create chat's Example 7 (updated 2025-12-03) and Add member's Example 6 (updated 2025-07-23)
	// give it, read 2026-12-24: "tenantId" beside the binding.
	#findMemberUser(accountTenantId: string, member: MemberCreation): SimulatedUser | null {
		return this.#findBoundUser(member.tenantId ?? accountTenantId, member['user@odata.bind']);
	}

	// The members of a creation, each with the roles it gives them, or null when it names a user the
	// simulator does not find.
	#findCreationMembers(
		account: SimulatedUser,
		members: readonly MemberCreation[]
	): CreationMember[] | null {
		const found: CreationMember[] = [];
		for (const member of members) {
			const user = this.#findMemberUser(account.tenantId, member);
			if (user === null) return null;
			found.push({ user, roles: member.roles });
		}
		return found;
	}

	// The guest accounts among the users, who take the role guest unless a chat's maker says
	// otherwise.
	#findGuestIds(userIds: readonly string[]): string[] {
		return userIds.filter((id) => this.#microsoft.findUserById(id)?.type === 'Guest');
	}

	// A chat's members with the id of their membership, which only the simulator can read back.
	#makeMemberships(chat: SimulatedChat): ChatMembership[] {
		const memberships: ChatMembership[] = [];
		for (const id of chat.memberIds) {
			const user = this.#microsoft.findUserById(id);
			if (user === null) continue;
			memberships.push({
				membershipId: makeMembershipId(chat.id, id),
				user: { tenantId: user.tenantId, teamsUserId: id }
			});
		}
		return memberships;
	}

	#findOneOnOne(oneId: string, otherId: string): SimulatedChat | null {
		for (const chat of this.#chats.values()) {
			if (
				chat.chatType === 'oneOnOne' &&
				chat.memberIds.includes(oneId) &&
				chat.memberIds.includes(otherId)
			) {
				return chat;
			}
		}
		return null;
	}

	// Changes the reactions of a message of a chat the user is a member of, moves its
	// lastModifiedDateTime, "Timestamp when the chat message is created (initial setting) or
	// modified, including when a reaction is added or removed." (chatMessage, updated 2026-08-05,
	// read 2026-12-07), and notifies it as updated.
	async #changeReactions(
		chatId: string,
		messageId: string,
		userId: string,
		change: (reactions: readonly SimulatedReaction[]) => readonly SimulatedReaction[]
	): Promise<PostedMessage | null> {
		return this.#replaceMessage(chatId, messageId, userId, (message) => ({
			...message,
			reactions: change(message.reactions)
		}));
	}

	// Replaces a message of the chat, for a member when one is named, moves its lastModifiedAt, past the
	// one it had even within the same millisecond, and notifies it, as updated unless the change is
	// another.
	async #replaceMessage(
		chatId: string,
		messageId: string,
		memberId: string | null,
		change: (message: SimulatedMessage) => SimulatedMessage,
		changeType: ChangeType = 'updated'
	): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const messages = this.#messages.get(chatId);
		const index = messages?.findIndex((message) => message.id === messageId) ?? -1;
		const message = messages?.[index];
		if (chat === undefined || messages === undefined || message === undefined) return null;
		if (memberId !== null && !chat.memberIds.includes(memberId)) return null;
		const lastModifiedAt = new Date(Math.max(Date.now(), message.lastModifiedAt.getTime() + 1));
		const updated: SimulatedMessage = { ...change(message), lastModifiedAt };
		messages[index] = updated;
		const deliveries = await this.#graph.notifyMessage(
			chat.memberIds,
			chatId,
			messageId,
			changeType
		);
		return { message: updated, deliveries };
	}

	// Keeps the file in the sender's OneDrive, shared with the chat's members, or in a site for one
	// that stands elsewhere, and names it in a reference attachment, whose id is a GUID as the eTag of
	// a drive item holds one (the media note, B.2).
	#keepFile(chatId: string, senderId: string, file: AttachedFile): SimulatedAttachment {
		const id = randomUUID();
		const elsewhere = file.elsewhere ?? null;
		const folder =
			elsewhere === null
				? `https://simulator-my.sharepoint.test/personal/${encodeURIComponent(senderId)}/Documents/Microsoft%20Teams%20Chat%20Files`
				: 'https://simulator.sharepoint.test/sites/team/Shared%20Documents';
		const location = `${folder}/${id}/${encodeURIComponent(file.name)}`;
		this.#files.set(location, {
			chatId,
			contentType: file.contentType,
			bytes: file.bytes,
			creatorId: elsewhere === null ? senderId : elsewhere.creatorId,
			readerIds: elsewhere?.readerIds ?? null
		});
		return { id, contentType: 'reference', content: null, contentUrl: location, name: file.name };
	}

	#findMessage(chatId: string, messageId: string): SimulatedMessage | null {
		return this.#messages.get(chatId)?.find((message) => message.id === messageId) ?? null;
	}

	// The quote of each of the chat's messages, in their order; null when the chat holds one not.
	#findQuotes(chatId: string, messageIds: readonly string[]): SimulatedAttachment[] | null {
		const references: SimulatedAttachment[] = [];
		for (const messageId of messageIds) {
			const quoted = this.#findMessage(chatId, messageId);
			if (quoted === null) return null;
			references.push(makeMessageReference(quoted));
		}
		return references;
	}

	// A message's id is the time of its creation in milliseconds, as in the run (feasibility study,
	// §8.4), made unique here. Its body shows each image it hosts as Graph's List messages does
	// (docs/research/2026-12-06-media-both-ways.md, A.1).
	async #post(
		chat: SimulatedChat,
		from: SimulatedSender | null,
		host: Hosting,
		eventDetail: string | null,
		attachments: readonly SimulatedAttachment[] = [],
		createdAt: Date | null = null,
		alsoNotified: readonly string[] = []
	): Promise<PostedMessage> {
		this.#lastMessageId = Math.max(Date.now(), this.#lastMessageId + 1);
		// A message sent days before keeps an id of now: ids only tell messages apart.
		const at = createdAt ?? new Date(this.#lastMessageId);
		const id = String(this.#lastMessageId);
		const message = {
			id,
			chatId: chat.id,
			from,
			...host(chat.id, id),
			attachments,
			reactions: [],
			eventDetail,
			createdAt: at,
			lastModifiedAt: at,
			deletedAt: null,
			lastEditedAt: null
		};
		this.#messages.get(chat.id)?.push(message);
		const deliveries = await this.#graph.notifyMessage(
			[...chat.memberIds, ...alsoNotified],
			chat.id,
			message.id
		);
		return { message, deliveries };
	}
}

// A message's body and the contents it hosts, once its id is known.
type Hosting = (
	chatId: string,
	messageId: string
) => Pick<SimulatedMessage, 'body' | 'hostedContents'>;

function hostNothing(body: MessageBody): Hosting {
	return () => ({ body, hostedContents: [] });
}

// The body of a message sent through Graph, each hosted content it names by a temporary id given
// its own address, as Graph's answer to Send chatMessage's Example 6 shows it
// (docs/research/2026-12-06-media-both-ways.md, B.1).
function hostSentContents(creation: MessageCreation): Hosting {
	return (chatId, messageId) => {
		let { content } = creation.body;
		const hostedContents = (creation.hostedContents ?? []).map((sent): SimulatedHostedContent => {
			const id = makeHostedContentId();
			const src = escapeHtml(makeHostedContentUrl(chatId, messageId, id));
			const temporaryId = sent['@microsoft.graph.temporaryId'];
			content = content.replaceAll(`../hostedContents/${temporaryId}/$value`, src);
			return {
				id,
				contentType: sent.contentType,
				bytes: Buffer.from(sent.contentBytes, 'base64'),
				isReadable: true
			};
		});
		return { body: { ...creation.body, content }, hostedContents };
	};
}

// The body with each pasted image shown after it, as Graph's List messages shows a hosted content
// (docs/research/2026-12-06-media-both-ways.md, A.1), and the images it hosts.
function hostImages(
	chatId: string,
	messageId: string,
	body: MessageBody,
	images: readonly PastedImage[]
): Pick<SimulatedMessage, 'body' | 'hostedContents'> {
	const hostedContents = images.map((image): SimulatedHostedContent => ({
		id: image.id ?? makeHostedContentId(),
		contentType: image.contentType,
		bytes: image.bytes,
		isReadable: image.isReadable
	}));
	const imagesHtml = images.map((image, index) => {
		const src = makeHostedContentUrl(chatId, messageId, hostedContents[index]?.id ?? '');
		const width = image.width === null ? '' : ` width="${image.width}"`;
		const height = image.height === null ? '' : ` height="${image.height}"`;
		return `<p><span><img src="${escapeHtml(src)}"${width}${height}></span></p>`;
	});
	return { body: { ...body, content: body.content + imagesHtml.join('') }, hostedContents };
}

// The id of a hosted content as Graph gave nine of them (the run of 2026-12-25 that followed R18,
// 23:32 Paris time): the base64 of `id=x_0-<region>-<hex>,type=1,url=https://<host>/v1/objects/
// 0-<region>-<hex>/views/imgo`. Microsoft does not document the form.
function makeHostedContentId(): string {
	const object = `0-weu-${randomBytes(16).toString('hex')}`;
	const id = `id=x_${object},type=1,url=https://as-prod.asyncgw.teams.microsoft.com/v1/objects/${object}/views/imgo`;
	return Buffer.from(id, 'utf8').toString('base64');
}

// The id an edit that sends the image's tag back gives it: one more `x_` after `id=`, and nothing
// else changed, the same stored object with the same bytes. An id of another form, as a test gave
// one, is replaced by another of its own.
function makeEditedHostedContentId(id: string): string {
	const decoded = Buffer.from(id, 'base64').toString('utf8');
	return decoded.startsWith('id=')
		? Buffer.from(`id=x_${decoded.slice('id='.length)}`, 'utf8').toString('base64')
		: makeHostedContentId();
}

// The body an edit sends, and the images the message still holds, each under another id, as Graph
// gave each image another one when an edit sent its tag back, with the same bytes: the old id
// served still, and the one before it no more. An image whose tag the body does not hold any longer
// is gone. An image of another site, which Teams does not host, stays where it is when its tag
// comes back, at the same address, and goes with the tag that does not (the run of 2026-12-25,
// 23:30 Paris time).
function renewHostedContents(
	message: SimulatedMessage,
	body: MessageBody
): Pick<SimulatedMessage, 'body' | 'hostedContents'> {
	let { content } = body;
	const hostedContents: SimulatedHostedContent[] = [];
	for (const hosted of message.hostedContents) {
		const path = `/hostedContents/${encodeURIComponent(hosted.id)}/$value`;
		if (!content.includes(path)) continue;
		const id = makeEditedHostedContentId(hosted.id);
		content = content.replaceAll(path, `/hostedContents/${encodeURIComponent(id)}/$value`);
		hostedContents.push({ ...hosted, id, previousId: hosted.id });
	}
	return { body: { ...body, content }, hostedContents };
}

// A message as an edit or a deletion reads it first, its attachments as Graph would give them whole.
export function toMessageToChange(message: SimulatedMessage): MessageToChange {
	return {
		senderId: message.from?.id ?? null,
		isDeleted: message.deletedAt !== null,
		body: message.body,
		attachments: message.attachments.map(
			({ id, contentType, content, contentUrl, name }): RawAttachment => ({
				id,
				contentType,
				content,
				contentUrl,
				name
			})
		)
	};
}

// The message once the request of an edit replaced its body and its attachments, its images under
// their new ids, and Teams marked it edited.
function applyEdit(message: SimulatedMessage, edit: MessageEdit): SimulatedMessage {
	return {
		...message,
		...renewHostedContents(message, edit.body),
		attachments: (edit.attachments ?? []).flatMap((raw) => toSimulatedAttachment(raw) ?? []),
		lastEditedAt: new Date()
	};
}

// An attachment an edit sends back, as the simulator keeps it; null for one that names no id or no
// type.
function toSimulatedAttachment(raw: RawAttachment): SimulatedAttachment | null {
	const { id, contentType, content, contentUrl, name } = raw;
	if (typeof id !== 'string' || typeof contentType !== 'string') return null;
	return {
		id,
		contentType,
		content: typeof content === 'string' ? content : null,
		contentUrl: typeof contentUrl === 'string' ? contentUrl : null,
		name: typeof name === 'string' ? name : null
	};
}

// A reply's quote of a message, as Graph lists it with the reply: a messageReference attachment
// whose id is the quoted message's, and whose content holds that id, a preview and the sender
// (docs/research/2026-12-07-beyond-plain-text.md, A.3). Nothing reads the content: the simulator
// keeps the id alone in it.
function makeMessageReference(quoted: SimulatedMessage): SimulatedAttachment {
	return {
		id: quoted.id,
		contentType: 'messageReference',
		content: JSON.stringify({ messageId: quoted.id }),
		contentUrl: null,
		name: null
	};
}

// The empty element by which a reply's body names each message it quotes, before its text.
function makeQuoteTags(attachments: readonly SimulatedAttachment[]): string {
	return makeAttachmentTags(attachments, 'messageReference');
}

// The empty element by which a message's body names each file it attaches, after its text.
function makeFileTags(attachments: readonly SimulatedAttachment[]): string {
	return makeAttachmentTags(attachments, 'reference');
}

function makeAttachmentTags(
	attachments: readonly SimulatedAttachment[],
	contentType: string
): string {
	return attachments
		.filter((attachment) => attachment.contentType === contentType)
		.map(({ id }) => `<attachment id="${escapeHtml(id)}"></attachment>`)
		.join('');
}

// The role a member of a chat takes, by the tenant of the account that lists them: "In-tenant guest
// users must be assigned the guest role. Out-of-tenant external users must be assigned with owner
// role." (Create chat, updated 2025-12-03, read 2026-12-24). A guest account of another tenant than
// the account's is an out-of-tenant user, so an owner.
function hasCreationRole(
	accountTenantId: string,
	user: SimulatedUser,
	roles: readonly CreationRole[]
): boolean {
	const [role] = roles;
	const isInTenantGuest = user.type === 'Guest' && isSameTenant(user.tenantId, accountTenantId);
	return roles.length === 1 && role === (isInTenantGuest ? 'guest' : 'owner');
}

function makeListingKey(chatId: string, messageId: string): string {
	return `${chatId}|${messageId}`;
}

// A membership's id is opaque to its readers: the simulator's holds the chat and the user.
function makeMembershipId(chatId: string, userId: string): string {
	return Buffer.from(`${chatId}|${userId}`).toString('base64url');
}

function toSender(user: SimulatedUser): SimulatedSender {
	return { id: user.id, tenantId: user.tenantId, displayName: user.displayName };
}

function isReactionOf(reaction: SimulatedReaction, userId: string, reactionType: string): boolean {
	return reaction.user.id === userId && reaction.reactionType === reactionType;
}
