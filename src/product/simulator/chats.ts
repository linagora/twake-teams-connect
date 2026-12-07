import { randomBytes } from 'node:crypto';

import { GRAPH_USERS_URL, type ChatCreation, type CreationRole } from '../graph/protocol.js';
import type { ChatType, MessageBody, Period } from '../port.js';
import type { Delivery, GraphAnswer, SimulatedGraph } from './graph.js';
import type { SimulatedMicrosoft, SimulatedUser } from './microsoft.js';

// Graph gives a system event no sender, and this body (feasibility study, §8.4).
const SYSTEM_EVENT_BODY: MessageBody = { contentType: 'html', content: '<systemEventMessage/>' };

export interface SimulatedChat {
	readonly id: string;
	readonly chatType: ChatType;
	readonly memberIds: readonly string[];
}

// Who wrote a message, as Graph's from.user gives it.
export interface SimulatedSender {
	readonly id: string;
	readonly tenantId: string;
	readonly displayName: string;
}

export interface SimulatedMessage {
	readonly id: string;
	readonly chatId: string;
	readonly from: SimulatedSender | null;
	readonly body: MessageBody;
	// What a system event reports, such as membersAddedEventMessageDetail; null for a message.
	readonly eventDetail: string | null;
	readonly createdAt: Date;
	readonly lastModifiedAt: Date;
}

export interface ChatWithLastMessage {
	readonly chat: SimulatedChat;
	readonly lastMessage: SimulatedMessage;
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
// bridge reads only what a notification names, or catches up when it may have lost some. Listing
// a user's chats names no chat.
export interface SimulatedRead {
	readonly operation: 'readMessage' | 'listMembers' | 'listChatsSince' | 'listMessagesModified';
	readonly chatId: string | null;
	readonly messageId: string | null;
}

// Teams chats as the simulator plays them, in memory: their members and their messages. Each
// message, system events included, is notified to the subscriptions of the chat's members.
export class SimulatedChats {
	readonly #microsoft: SimulatedMicrosoft;
	readonly #graph: SimulatedGraph;
	readonly #chats = new Map<string, SimulatedChat>();
	readonly #messages = new Map<string, SimulatedMessage[]>();
	readonly #reads: SimulatedRead[] = [];
	#lastMessageId = 0;

	constructor(microsoft: SimulatedMicrosoft, graph: SimulatedGraph) {
		this.#microsoft = microsoft;
		this.#graph = graph;
	}

	// A 1:1 holds two members, and its id has the form Graph gave in the run, with both members'
	// ids; a group's ends in @thread.v2 (feasibility study, §8.4).
	async createChat(chatType: ChatType, memberIds: readonly string[]): Promise<CreatedChat | null> {
		if (
			memberIds.length === 0 ||
			new Set(memberIds).size !== memberIds.length ||
			memberIds.some((id) => this.#microsoft.findUserById(id) === null) ||
			(chatType === 'oneOnOne' && memberIds.length !== 2)
		) {
			return null;
		}
		const id =
			chatType === 'oneOnOne'
				? `19:${memberIds.join('_')}@unq.gbl.spaces`
				: `19:${randomBytes(16).toString('hex')}@thread.v2`;
		if (this.#chats.has(id)) return null;
		const chat = { id, chatType, memberIds: [...memberIds] };
		this.#chats.set(id, chat);
		this.#messages.set(id, []);
		const creation = await this.#post(
			chat,
			null,
			SYSTEM_EVENT_BODY,
			'membersAddedEventMessageDetail'
		);
		return { chat, creation };
	}

	// POST /chats for a 1:1, by the access token's account. The page asks that each member, its
	// creator included, be listed, and take the role owner, or guest for an in-tenant guest; an
	// existing 1:1 comes back (Create chat, updated 2025-12-03, read 2026-12-06; feasibility study,
	// E3). For a user it does not find, the simulator answers 404, as Graph did in the contract run
	// of 2026-12-07; the page names no status for a body that breaks those rules, for which the
	// simulator answers 400.
	async createChatAs(
		accessToken: string,
		creation: ChatCreation
	): Promise<GraphAnswer<SimulatedChat>> {
		await this.#microsoft.waitToAnswer();
		const account = this.#microsoft.findAccount(accessToken);
		if (account === null) return { status: 401 };
		const members: { user: SimulatedUser; roles: readonly CreationRole[] }[] = [];
		for (const member of creation.members) {
			const user = this.#findBoundUser(account.tenantId, member['user@odata.bind']);
			if (user === null) return { status: 404 };
			members.push({ user, roles: member.roles });
		}
		const [first, second, ...others] = members;
		if (
			creation.chatType !== 'oneOnOne' ||
			first === undefined ||
			second === undefined ||
			others.length > 0 ||
			first.user.id === second.user.id ||
			(first.user.id !== account.id && second.user.id !== account.id) ||
			members.some(({ user, roles }) => !hasCreationRole(user, roles))
		) {
			return { status: 400 };
		}
		const existing = this.#findOneOnOne(first.user.id, second.user.id);
		if (existing !== null) return { status: 201, value: existing };
		const created = await this.createChat('oneOnOne', [first.user.id, second.user.id]);
		return created === null ? { status: 400 } : { status: 201, value: created.chat };
	}

	// A member writes, as the Teams client does: in HTML.
	async postMessage(chatId: string, senderId: string, html: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const sender = this.#microsoft.findUserById(senderId);
		if (chat === undefined || sender === null || !chat.memberIds.includes(senderId)) return null;
		return this.#post(chat, toSender(sender), { contentType: 'html', content: html }, null);
	}

	async postSystemEvent(chatId: string, eventDetail: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return null;
		return this.#post(chat, null, SYSTEM_EVENT_BODY, eventDetail);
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

	// GET /chats/{chat-id}/messages/{message-id}, for a member of the chat.
	async readMessage(
		accessToken: string,
		chatId: string,
		messageId: string
	): Promise<GraphAnswer<SimulatedMessage>> {
		await this.#microsoft.waitToAnswer();
		this.#reads.push({ operation: 'readMessage', chatId, messageId });
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const message = this.#findMessage(chatId, messageId);
		return message === null ? { status: 404 } : { status: 200, value: message };
	}

	// POST /chats/{chat-id}/messages, for a member of the chat: the message comes from the access
	// token's account, and is notified like any other. Graph answers a send in a chat that does not
	// exist 404, and an account outside the chat 403 (contract run, 2026-12-06). The answer's delay
	// comes after the message is held and notified, so that tests can make the bridge meet the
	// notification of its own send before the answer: whether Graph ever does so is not known.
	async sendMessage(
		accessToken: string,
		chatId: string,
		body: MessageBody
	): Promise<GraphAnswer<SimulatedMessage>> {
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) {
			await this.#microsoft.waitToAnswer();
			return found;
		}
		const posted = await this.#post(found.chat, toSender(found.user), body, null);
		await this.#microsoft.waitToAnswer();
		return { status: 201, value: posted.message };
	}

	// The chat with its members, for a member of the chat. Graph answers an account outside the chat
	// 404 here, where it answers 403 to read one of the chat's messages (contract run, 2026-12-06).
	async readChat(accessToken: string, chatId: string): Promise<GraphAnswer<ChatWithMembers>> {
		await this.#microsoft.waitToAnswer();
		this.#reads.push({ operation: 'listMembers', chatId, messageId: null });
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found.status === 403 ? { status: 404 } : found;
		const members = found.chat.memberIds.flatMap((id) => {
			const user = this.#microsoft.findUserById(id);
			return user === null ? [] : [user];
		});
		return { status: 200, value: { chat: found.chat, members } };
	}

	// GET /me/chats with each chat's last message, newest first, as Graph sorts them on
	// lastMessagePreview/createdDateTime (List chats, updated 2026-04-13, read 2026-12-05). A
	// simulated chat holds at least the system event of its creation.
	async listChats(accessToken: string): Promise<GraphAnswer<readonly ChatWithLastMessage[]>> {
		await this.#microsoft.waitToAnswer();
		this.#reads.push({ operation: 'listChatsSince', chatId: null, messageId: null });
		const user = this.#microsoft.findAccount(accessToken);
		if (user === null) return { status: 401 };
		const listed = [...this.#chats.values()].flatMap((chat) => {
			const lastMessage = this.#messages.get(chat.id)?.at(-1);
			return chat.memberIds.includes(user.id) && lastMessage !== undefined
				? [{ chat, lastMessage }]
				: [];
		});
		const lastAt = ({ lastMessage }: ChatWithLastMessage): number =>
			lastMessage.createdAt.getTime();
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
		this.#reads.push({ operation: 'listMessagesModified', chatId, messageId: null });
		const found = this.#findAccountInChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const messages = (this.#messages.get(chatId) ?? []).filter(
			({ lastModifiedAt }) => lastModifiedAt > period.after && lastModifiedAt < period.before
		);
		return { status: 200, value: messages.reverse() };
	}

	listReads(): readonly SimulatedRead[] {
		return [...this.#reads];
	}

	#findAccountInChat(
		accessToken: string,
		chatId: string
	):
		| { readonly chat: SimulatedChat; readonly user: SimulatedUser }
		| { readonly status: 401 | 403 | 404 } {
		const user = this.#microsoft.findAccount(accessToken);
		if (user === null) return { status: 401 };
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return { status: 404 };
		if (!chat.memberIds.includes(user.id)) return { status: 403 };
		return { chat, user };
	}

	// A binding names a user of Graph's users by id, or by user principal name in the tenant.
	#findBoundUser(tenantId: string, binding: string): SimulatedUser | null {
		const prefix = `${GRAPH_USERS_URL}('`;
		if (!binding.startsWith(prefix) || !binding.endsWith("')")) return null;
		const reference = binding.slice(prefix.length, -2).replaceAll("''", "'");
		const byId = this.#microsoft.findUserById(reference);
		if (byId !== null) return byId.tenantId === tenantId ? byId : null;
		return this.#microsoft.findUserByPrincipalName(tenantId, reference);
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

	#findMessage(chatId: string, messageId: string): SimulatedMessage | null {
		return this.#messages.get(chatId)?.find((message) => message.id === messageId) ?? null;
	}

	// A message's id is the time of its creation in milliseconds, as in the run (feasibility study,
	// §8.4), made unique here.
	async #post(
		chat: SimulatedChat,
		from: SimulatedSender | null,
		body: MessageBody,
		eventDetail: string | null
	): Promise<PostedMessage> {
		this.#lastMessageId = Math.max(Date.now(), this.#lastMessageId + 1);
		const at = new Date(this.#lastMessageId);
		const message = {
			id: String(this.#lastMessageId),
			chatId: chat.id,
			from,
			body,
			eventDetail,
			createdAt: at,
			lastModifiedAt: at
		};
		this.#messages.get(chat.id)?.push(message);
		const deliveries = await this.#graph.notifyMessage(chat.memberIds, chat.id, message.id);
		return { message, deliveries };
	}
}

function hasCreationRole(user: SimulatedUser, roles: readonly CreationRole[]): boolean {
	const [role] = roles;
	return roles.length === 1 && role === (user.type === 'Guest' ? 'guest' : 'owner');
}

function toSender(user: SimulatedUser): SimulatedSender {
	return { id: user.id, tenantId: user.tenantId, displayName: user.displayName };
}
