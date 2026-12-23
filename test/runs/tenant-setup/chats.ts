import { z } from 'zod';

import { defineCommand, RunProblem, type Command, type RunContext } from './command.js';
import { isGuid } from './scrub.js';
import { objectId, recordCall, sessionName } from './steps.js';
import { MEMBER_ROLES } from './teams.js';

// The chats of the questions on messages: one the run creates, or one a member started in Teams,
// each under a label the agent gives it. A chat's id looks like an address, so it stays in memory with
// the ids of the messages the run writes there, and the results file keeps none of them.
export interface KnownChat {
	readonly id: string;
	// The ids of the messages the run wrote in the chat, in order.
	readonly sent: string[];
}

const CHAT_TYPES = ['oneOnOne', 'group', 'meeting'] as const;
const chatLabel = z
	.string()
	.regex(/^[a-z0-9][a-z0-9-]{0,40}$/, 'A label of lowercase letters, digits and dashes');

const createdChatSchema = z.object({ id: z.string().min(1) });
const listedChatSchema = z.object({
	id: z.string().min(1),
	chatType: z.string(),
	lastUpdatedDateTime: z.string().nullish()
});
const sentMessageSchema = z.object({ id: z.string().min(1) });
const messageSchema = z.object({
	id: z.string().min(1),
	messageType: z.string().nullish(),
	from: z.object({ user: z.object({ id: z.string() }).nullish() }).nullish()
});

function requireChat(context: RunContext, label: string): KnownChat {
	const chat = context.chats.get(label);
	if (chat === undefined) {
		throw new RunProblem(`No chat is known as ${label}: create or find it first`);
	}
	return chat;
}

function makeMessagesPath(chat: KnownChat): string {
	return `/chats/${encodeURIComponent(chat.id)}/messages`;
}

// The only text the run writes: it says what it is, and its number tells the run's messages apart.
function makeRunText(number: number): string {
	return `A message of the tenant setup run, number ${number}.`;
}

export const chatCommands: readonly Command[] = [
	defineCommand({
		name: 'create-chat',
		help:
			'Creates a chat between accounts in the session: a 1:1 for two, a group for more. With a label, ' +
			'keeps its id in memory for send-message and read-messages, never in the file. ' +
			'Arguments: session, members (userId and roles), label.',
		args: z.strictObject({
			session: sessionName,
			members: z
				.array(z.strictObject({ userId: objectId, roles: MEMBER_ROLES }))
				.min(2)
				.max(10),
			label: chatLabel.optional()
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: '/chats',
					body: {
						chatType: args.members.length === 2 ? 'oneOnOne' : 'group',
						members: args.members.map(({ userId, roles }) => ({
							'@odata.type': '#microsoft.graph.aadUserConversationMember',
							roles,
							'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${userId}')`
						}))
					}
				},
				createdChatSchema
			);
			if (call.result.ok && args.label !== undefined) {
				context.chats.set(args.label, { id: call.result.value.id, sent: [] });
			}
			recordCall(context, 'create-chat', null, session, call, {
				facts: {
					memberCount: args.members.length,
					...(args.label === undefined ? {} : { label: args.label })
				}
			});
		}
	}),
	defineCommand({
		name: 'find-chat',
		help:
			"Finds the session's latest chat of a type, such as one a member started in Teams, and keeps it in memory " +
			'under a label. Arguments: session, chatType (oneOnOne, group or meeting), label.',
		args: z.strictObject({
			session: sessionName,
			chatType: z.enum(CHAT_TYPES),
			label: chatLabel
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graphItems(
				session,
				{
					method: 'GET',
					path: '/me/chats',
					query: { $select: 'id,chatType,lastUpdatedDateTime' }
				},
				listedChatSchema
			);
			const ofThatType = call.result.ok
				? call.result.value.filter(({ chatType }) => chatType === args.chatType)
				: [];
			const [latest] = [...ofThatType].sort((one, other) =>
				(other.lastUpdatedDateTime ?? '').localeCompare(one.lastUpdatedDateTime ?? '')
			);
			if (latest !== undefined) context.chats.set(args.label, { id: latest.id, sent: [] });
			recordCall(context, 'find-chat', null, session, call, {
				facts: {
					chatType: args.chatType,
					label: args.label,
					found: latest !== undefined,
					ofThatType: ofThatType.length
				}
			});
		}
	}),
	defineCommand({
		name: 'send-message',
		help:
			"Writes the run's own numbered text in a chat kept under a label, never a text of the agent's. " +
			'Arguments: session, chat (the label).',
		args: z.strictObject({ session: sessionName, chat: chatLabel }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const chat = requireChat(context, args.chat);
			const number = chat.sent.length + 1;
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: makeMessagesPath(chat),
					body: { body: { contentType: 'text', content: makeRunText(number) } }
				},
				sentMessageSchema
			);
			if (call.result.ok) chat.sent.push(call.result.value.id);
			recordCall(context, 'send-message', null, session, call, {
				facts: { chat: args.chat, number }
			});
		}
	}),
	defineCommand({
		name: 'read-messages',
		help:
			"Reads the messages of a chat kept under a label and counts them, the run's own and the others, " +
			'with the account ids of their senders, never a text. Arguments: session, chat (the label).',
		args: z.strictObject({ session: sessionName, chat: chatLabel }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const chat = requireChat(context, args.chat);
			const call = await context.calls.graphItems(
				session,
				{ method: 'GET', path: makeMessagesPath(chat) },
				messageSchema
			);
			const items = call.result.ok ? call.result.value : null;
			// A chat also holds the events Teams writes, such as a member added, which no one sent.
			const messages = (items ?? []).filter(
				({ messageType }) =>
					messageType === undefined || messageType === null || messageType === 'message'
			);
			const runMessages = messages.filter(({ id }) => chat.sent.includes(id)).length;
			const senders = [
				...new Set(
					messages.flatMap(({ from }) => {
						const userId = from?.user?.id;
						return isGuid(userId) ? [userId.toLowerCase()] : [];
					})
				)
			].sort();
			recordCall(context, 'read-messages', null, session, call, {
				...(items === null
					? { facts: { chat: args.chat } }
					: {
							ids: { senders },
							facts: {
								chat: args.chat,
								count: messages.length,
								runMessages,
								otherMessages: messages.length - runMessages,
								events: items.length - messages.length
							}
						})
			});
		}
	})
];
