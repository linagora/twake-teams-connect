import { randomBytes } from 'node:crypto';

import type { ChatType, MessageBody } from '../port.js';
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

// A Graph read of a chat, for tests to check that the bridge reads only what a notification names.
export interface SimulatedRead {
	readonly operation: 'readMessage' | 'listMembers';
	readonly chatId: string;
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

	// A member writes, as the Teams client does: in HTML.
	async postMessage(chatId: string, senderId: string, html: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		const sender = this.#microsoft.findUserById(senderId);
		if (chat === undefined || sender === null || !chat.memberIds.includes(senderId)) return null;
		const from = { id: sender.id, tenantId: sender.tenantId, displayName: sender.displayName };
		return this.#post(chat, from, { contentType: 'html', content: html }, null);
	}

	async postSystemEvent(chatId: string, eventDetail: string): Promise<PostedMessage | null> {
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return null;
		return this.#post(chat, null, SYSTEM_EVENT_BODY, eventDetail);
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
		const found = this.#findOwnChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const message = this.#findMessage(chatId, messageId);
		return message === null ? { status: 404 } : { status: 200, value: message };
	}

	// The chat with its members, for a member of the chat.
	async readChat(accessToken: string, chatId: string): Promise<GraphAnswer<ChatWithMembers>> {
		await this.#microsoft.waitToAnswer();
		this.#reads.push({ operation: 'listMembers', chatId, messageId: null });
		const found = this.#findOwnChat(accessToken, chatId);
		if (!('chat' in found)) return found;
		const members = found.chat.memberIds.flatMap((id) => {
			const user = this.#microsoft.findUserById(id);
			return user === null ? [] : [user];
		});
		return { status: 200, value: { chat: found.chat, members } };
	}

	listReads(): readonly SimulatedRead[] {
		return [...this.#reads];
	}

	#findOwnChat(
		accessToken: string,
		chatId: string
	): { readonly chat: SimulatedChat } | { readonly status: 401 | 403 | 404 } {
		const user = this.#microsoft.findAccount(accessToken);
		if (user === null) return { status: 401 };
		const chat = this.#chats.get(chatId);
		if (chat === undefined) return { status: 404 };
		if (!chat.memberIds.includes(user.id)) return { status: 403 };
		return { chat };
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
		const message = { id: String(this.#lastMessageId), chatId: chat.id, from, body, eventDetail };
		this.#messages.get(chat.id)?.push(message);
		const deliveries = await this.#graph.notifyMessage(chat.memberIds, chat.id, message.id);
		return { message, deliveries };
	}
}
