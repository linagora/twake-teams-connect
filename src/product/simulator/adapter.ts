import type { MicrosoftClient } from '../../config.js';
import {
	CHANGE_TYPES,
	makeAuthorizeUrlAt,
	type AdapterResult,
	type Capability,
	type ChatMembers,
	type LinkedAccount,
	type Subscription,
	type TeamsAdapter,
	type TeamsMessage
} from '../port.js';
import type { ChatWithMembers, SimulatedChats, SimulatedMessage } from './chats.js';
import type { GraphAnswer, SimulatedGraph, SimulatedSubscription } from './graph.js';
import type { SimulatedMicrosoft } from './microsoft.js';

// The operations the simulator offers, for a link whose account does not lack them.
const SIMULATED_CAPABILITIES: readonly Capability[] = ['receiveEvents', 'listMembers'];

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
		createSubscription: (access, request) =>
			ifCapable(access, 'receiveEvents', async () =>
				toSubscription(
					await graph.createSubscription(access.accessToken, {
						changeType: CHANGE_TYPES.join(','),
						notificationUrl: request.notificationUrl,
						lifecycleNotificationUrl: request.lifecycleNotificationUrl,
						resource: `/users/${access.teamsUserId}/chats/getAllMessages`,
						expirationDateTime: request.expiresAt.toISOString(),
						clientState: request.clientState,
						includeResourceData: false
					})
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
				return 'value' in answer ? { ok: true, value: null } : toFailure(answer.status);
			}),
		readMessage: (access, chatId, messageId) =>
			ifCapable(access, 'receiveEvents', async () =>
				toTeamsMessage(await chats.readMessage(access.accessToken, chatId, messageId))
			),
		listMembers: (access, chatId) =>
			ifCapable(access, 'listMembers', async () =>
				toChatMembers(await chats.readChat(access.accessToken, chatId))
			),
		isHealthy: async () => microsoft.isHealthy
	};
}

function toTeamsMessage(answer: GraphAnswer<SimulatedMessage>): AdapterResult<TeamsMessage> {
	if (!('value' in answer)) return toFailure(answer.status);
	const { id, chatId, from, body, eventDetail } = answer.value;
	return {
		ok: true,
		value: {
			id,
			chatId,
			sender: from === null ? null : { tenantId: from.tenantId, teamsUserId: from.id },
			isSystemEvent: eventDetail !== null,
			body
		}
	};
}

function toChatMembers(answer: GraphAnswer<ChatWithMembers>): AdapterResult<ChatMembers> {
	if (!('value' in answer)) return toFailure(answer.status);
	return {
		ok: true,
		value: {
			chatType: answer.value.chat.chatType,
			members: answer.value.members.map((user) => ({
				tenantId: user.tenantId,
				teamsUserId: user.id,
				displayName: user.displayName
			}))
		}
	};
}

function toSubscription(answer: GraphAnswer<SimulatedSubscription>): AdapterResult<Subscription> {
	if (!('value' in answer)) return toFailure(answer.status);
	return {
		ok: true,
		value: { id: answer.value.id, expiresAt: new Date(answer.value.expirationDateTime) }
	};
}

// Graph answers 404 for a subscription that expired or was deleted (feasibility study, §8.3, from
// Update subscription).
function toFailure(status: number): AdapterResult<never> {
	return { ok: false, failure: status === 404 ? 'NOT_FOUND' : 'REFUSED' };
}
