import type { MicrosoftClient } from '../../config.js';
import {
	makeChatCreation,
	makeMessageCreation,
	makeSubscriptionCreation,
	toAdapterFailure
} from '../graph/protocol.js';
import {
	makeAuthorizeUrlAt,
	type AdapterResult,
	type Capability,
	type ChatActivity,
	type ChatMembers,
	type LinkedAccount,
	type ListedMessage,
	type OpenedChat,
	type SentMessage,
	type Subscription,
	type TeamsAdapter,
	type TeamsMessage
} from '../port.js';
import type {
	ChatWithLastMessage,
	ChatWithMembers,
	SimulatedChats,
	SimulatedMessage
} from './chats.js';
import type { GraphAnswer, SimulatedGraph, SimulatedSubscription } from './graph.js';
import type { SimulatedMicrosoft } from './microsoft.js';

// The operations the simulator offers, for a link whose account does not lack them.
const SIMULATED_CAPABILITIES: readonly Capability[] = [
	'sendMessage',
	'receiveEvents',
	'resolveIdentity',
	'createChat',
	'listMembers'
];

export interface SimulatorAdapterOptions {
	readonly microsoft: SimulatedMicrosoft;
	readonly graph: SimulatedGraph;
	readonly chats: SimulatedChats;
	// Where browsers reach the simulator's sign-in pages.
	readonly publicUrl: string;
	readonly client: MicrosoftClient;
}

// The TeamsAdapter on the simulator: it calls the simulated Microsoft as the Graph adapter calls
// Microsoft, as a confidential client.
export function makeSimulatorAdapter(options: SimulatorAdapterOptions): TeamsAdapter {
	const { microsoft, graph, chats, client } = options;
	const findCapabilities = (link: LinkedAccount): readonly Capability[] | null => {
		const user = microsoft.findUser(link.tenantId, link.teamsUserId);
		if (user === null) return null;
		return SIMULATED_CAPABILITIES.filter((capability) => !user.lacks.includes(capability));
	};
	// An operation the link lacks answers UNSUPPORTED before it reaches Graph.
	const ifCapable = async <T extends object | null>(
		link: LinkedAccount,
		capability: Capability,
		operation: () => Promise<AdapterResult<T>>
	): Promise<AdapterResult<T>> =>
		(findCapabilities(link)?.includes(capability) ?? false)
			? operation()
			: { ok: false, failure: 'UNSUPPORTED' };
	return {
		makeAuthorizeUrl: (request) => makeAuthorizeUrlAt(options.publicUrl, client.clientId, request),
		connect: async (signIn) => {
			const redeemed = microsoft.redeemCode({
				...client,
				code: signIn.code,
				codeVerifier: signIn.codeVerifier,
				redirectUri: signIn.redirectUri
			});
			if (!redeemed.ok) return { ok: false, failure: 'REFUSED' };
			const account = microsoft.findAccount(redeemed.accessToken);
			if (account === null) return { ok: false, failure: 'REFUSED' };
			return {
				ok: true,
				value: {
					account: {
						id: account.id,
						tenantId: account.tenantId,
						type: account.type,
						email: account.email
					},
					refreshToken: redeemed.refreshToken
				}
			};
		},
		refreshAccess: async (link, refreshToken) => {
			const refreshed = await microsoft.refresh({ ...client, refreshToken });
			if (!refreshed.ok) return { ok: false, failure: 'REFUSED' };
			const account = microsoft.findAccount(refreshed.accessToken);
			if (account?.tenantId !== link.tenantId || account.id !== link.teamsUserId) {
				return { ok: false, failure: 'REFUSED' };
			}
			return {
				ok: true,
				value: {
					access: { ...link, accessToken: refreshed.accessToken },
					refreshToken: refreshed.refreshToken
				}
			};
		},
		listCapabilities: async (link) => {
			const capabilities = findCapabilities(link);
			return capabilities === null
				? { ok: false, failure: 'REFUSED' }
				: { ok: true, value: capabilities };
		},
		// The address names a member without a call (docs/decisions.md, 2026-12-06).
		resolveIdentity: (link, email) =>
			ifCapable(link, 'resolveIdentity', async () => ({
				ok: true,
				value: { tenantId: link.tenantId, userReference: email, type: 'Member', isVerified: false }
			})),
		createChat: (access, accountType, partner) =>
			ifCapable(access, 'createChat', async (): Promise<AdapterResult<OpenedChat>> => {
				const answer = await chats.createChatAs(
					access.accessToken,
					makeChatCreation(access, accountType, partner)
				);
				return 'value' in answer
					? { ok: true, value: { chatId: answer.value.id } }
					: toAdapterFailure(answer.status);
			}),
		sendMessage: (access, chatId, text) =>
			ifCapable(access, 'sendMessage', async () =>
				toSentMessage(
					await chats.sendMessage(access.accessToken, chatId, makeMessageCreation(text).body)
				)
			),
		createSubscription: (access, request) =>
			ifCapable(access, 'receiveEvents', async () =>
				toSubscription(
					await graph.createSubscription(
						access.accessToken,
						makeSubscriptionCreation(access, request)
					)
				)
			),
		renewSubscription: (access, subscriptionId, expiresAt) =>
			ifCapable(access, 'receiveEvents', async () =>
				toSubscription(
					await graph.renewSubscription(access.accessToken, subscriptionId, expiresAt.toISOString())
				)
			),
		deleteSubscription: (access, subscriptionId) =>
			ifCapable(access, 'receiveEvents', async (): Promise<AdapterResult<null>> => {
				const answer = await graph.deleteSubscription(access.accessToken, subscriptionId);
				return 'value' in answer ? { ok: true, value: null } : toAdapterFailure(answer.status);
			}),
		readMessage: (access, chatId, messageId) =>
			ifCapable(access, 'receiveEvents', async () =>
				toTeamsMessage(await chats.readMessage(access.accessToken, chatId, messageId))
			),
		listMembers: (access, chatId) =>
			ifCapable(access, 'listMembers', async () =>
				toChatMembers(await chats.readChat(access.accessToken, chatId))
			),
		listChatsSince: (access, since) =>
			ifCapable(access, 'receiveEvents', async () =>
				toChatActivities(await chats.listChats(access.accessToken), since)
			),
		listMessagesModified: (access, chatId, period) =>
			ifCapable(access, 'receiveEvents', async () =>
				toListedMessages(await chats.listMessages(access.accessToken, chatId, period))
			),
		isHealthy: async () => microsoft.isHealthy
	};
}

function toSentMessage(answer: GraphAnswer<SimulatedMessage>): AdapterResult<SentMessage> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	return { ok: true, value: { id: answer.value.id } };
}

function toTeamsMessage(answer: GraphAnswer<SimulatedMessage>): AdapterResult<TeamsMessage> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	return { ok: true, value: normalizeMessage(answer.value) };
}

// Graph lists a chat's messages newest first; the port gives the oldest first.
function toListedMessages(
	answer: GraphAnswer<readonly SimulatedMessage[]>
): AdapterResult<readonly ListedMessage[]> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	const listed = answer.value.map((message) => ({
		...normalizeMessage(message),
		lastModifiedAt: message.lastModifiedAt
	}));
	return { ok: true, value: listed.reverse() };
}

function normalizeMessage(message: SimulatedMessage): TeamsMessage {
	const { id, chatId, from, body, eventDetail } = message;
	return {
		id,
		chatId,
		sender: from === null ? null : { tenantId: from.tenantId, teamsUserId: from.id },
		isSystemEvent: eventDetail !== null,
		body
	};
}

// The chats whose last message came after the date, in Graph's order, newest first.
function toChatActivities(
	answer: GraphAnswer<readonly ChatWithLastMessage[]>,
	since: Date
): AdapterResult<readonly ChatActivity[]> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	const active = answer.value.flatMap(({ chat, lastMessage }) =>
		lastMessage.createdAt > since ? [{ chatId: chat.id, lastMessageAt: lastMessage.createdAt }] : []
	);
	return { ok: true, value: active };
}

function toChatMembers(answer: GraphAnswer<ChatWithMembers>): AdapterResult<ChatMembers> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	return {
		ok: true,
		value: {
			chatType: answer.value.chat.chatType,
			// The runs listed a member as an owner and a guest account as a guest (feasibility study,
			// §8.4, E5, and §8.5, I5).
			members: answer.value.members.map((user) => ({
				tenantId: user.tenantId,
				teamsUserId: user.id,
				displayName: user.displayName,
				email: user.email,
				roles: [user.type === 'Guest' ? 'guest' : 'owner']
			}))
		}
	};
}

function toSubscription(answer: GraphAnswer<SimulatedSubscription>): AdapterResult<Subscription> {
	if (!('value' in answer)) return toAdapterFailure(answer.status);
	return {
		ok: true,
		value: { id: answer.value.id, expiresAt: new Date(answer.value.expirationDateTime) }
	};
}
