import { z } from 'zod';

import {
	isChatType,
	makeAuthorizeUrlAt,
	type AdapterResult,
	type Capability,
	type ChatMember,
	type Subscription,
	type TeamsAdapter,
	type TeamsMessage
} from '../port.js';
import {
	AUTHORITY_URL,
	fetchGraph,
	fetchGraphItems,
	fetchTokens,
	type MicrosoftAnswer,
	type MicrosoftDeps
} from './client.js';
import { makeSubscriptionCreation, toAdapterFailure } from './protocol.js';

// Graph offers these to every link: in the guest account run of 2026-12-05, a guest account was
// notified of its chat messages and listed a chat's members (spec #1, its gate).
const GRAPH_CAPABILITIES: readonly Capability[] = ['receiveEvents', 'listMembers'];

// A tenant's OpenID Connect discovery document needs no token ("a publicly accessible endpoint",
// OpenID Connect on the Microsoft identity platform, 2026-12-05). The readiness check waits 3
// seconds; the timeout frees the request after them.
const DISCOVERY_URL = `${AUTHORITY_URL}/organizations/v2.0/.well-known/openid-configuration`;
const HEALTH_TIMEOUT_MS = 3_000;

const REFUSED = { ok: false, failure: 'REFUSED' } as const;
const UNSUPPORTED = { ok: false, failure: 'UNSUPPORTED' } as const;

// A guest account's user principal name is its address followed by #EXT# and the tenant's
// domain (User properties, 2026-12-01): the address it carries is in mail, when set.
const meSchema = z.object({
	id: z.string().min(1),
	userType: z.string().nullish(),
	mail: z.string().nullish(),
	userPrincipalName: z.string()
});

// With User.Read, Graph gives the organization's id, display name and verified domains (feasibility
// study, §8.3, from Get organization).
const organizationSchema = z
	.object({ value: z.tuple([z.object({ id: z.string().min(1) })]) })
	.transform(({ value: [organization] }) => organization);

const subscriptionSchema = z
	.object({
		id: z.string().min(1),
		expirationDateTime: z.string().refine((value) => !Number.isNaN(Date.parse(value)))
	})
	.transform((subscription): Subscription => ({
		id: subscription.id,
		expiresAt: new Date(subscription.expirationDateTime)
	}));

// A sender is a teamworkUserIdentity, whose tenant id Graph may leave out (feasibility study,
// §4.5). A system event has no sender and an eventDetail (§8.4).
const messageSchema = z.object({
	id: z.string().min(1),
	from: z
		.object({
			user: z.object({ id: z.string().min(1), tenantId: z.string().nullish() }).nullish()
		})
		.nullish(),
	body: z.object({ contentType: z.enum(['html', 'text']), content: z.string() }),
	eventDetail: z.record(z.string(), z.unknown()).nullish()
});

const chatSchema = z.object({ chatType: z.string() });

// An aadUserConversationMember names the user and their tenant (feasibility study, §4.5).
const memberSchema = z.object({
	userId: z.string().nullish(),
	tenantId: z.string().nullish(),
	displayName: z.string().nullish()
});

// The TeamsAdapter on Microsoft Graph: the sponsor's multi-tenant app signs each account in as a
// confidential client, at the authority of the link's tenant, and calls Graph with the link's
// delegated token.
export function makeGraphAdapter(deps: MicrosoftDeps): TeamsAdapter {
	return {
		makeAuthorizeUrl: (request) => makeAuthorizeUrlAt(AUTHORITY_URL, deps.client.clientId, request),
		connect: async (signIn) => {
			const tokens = await fetchTokens(deps, 'connect', signIn.tenantId, {
				grant_type: 'authorization_code',
				code: signIn.code,
				redirect_uri: signIn.redirectUri,
				code_verifier: signIn.codeVerifier
			});
			if (!tokens.ok) return REFUSED;
			const { accessToken, refreshToken } = tokens.value;
			const me = await fetchGraph(
				deps,
				'connect',
				accessToken,
				{ method: 'GET', path: '/me', query: { $select: 'id,userType,mail,userPrincipalName' } },
				meSchema
			);
			if (!me.ok) return REFUSED;
			const organization = await fetchGraph(
				deps,
				'connect',
				accessToken,
				{ method: 'GET', path: '/organization', query: { $select: 'id' } },
				organizationSchema
			);
			if (!organization.ok) return REFUSED;
			const { id, userType, mail, userPrincipalName } = me.value;
			return {
				ok: true,
				value: {
					account: {
						id,
						tenantId: organization.value.id,
						type: userType === 'Guest' ? 'Guest' : 'Member',
						email: mail === null || mail === undefined || mail === '' ? userPrincipalName : mail
					},
					refreshToken
				}
			};
		},
		refreshAccess: async (link, refreshToken) => {
			const tokens = await fetchTokens(deps, 'refreshAccess', link.tenantId, {
				grant_type: 'refresh_token',
				refresh_token: refreshToken
			});
			if (!tokens.ok) return REFUSED;
			return {
				ok: true,
				value: {
					access: {
						tenantId: link.tenantId,
						teamsUserId: link.teamsUserId,
						accessToken: tokens.value.accessToken
					},
					refreshToken: tokens.value.refreshToken
				}
			};
		},
		listCapabilities: async () => ({ ok: true, value: GRAPH_CAPABILITIES }),
		createSubscription: async (access, request) =>
			toSubscriptionResult(
				await fetchGraph(
					deps,
					'createSubscription',
					access.accessToken,
					{
						method: 'POST',
						path: '/subscriptions',
						body: makeSubscriptionCreation(access, request)
					},
					subscriptionSchema
				)
			),
		renewSubscription: async (access, subscriptionId, expiresAt) =>
			toSubscriptionResult(
				await fetchGraph(
					deps,
					'renewSubscription',
					access.accessToken,
					{
						method: 'PATCH',
						path: `/subscriptions/${encodeURIComponent(subscriptionId)}`,
						body: { expirationDateTime: expiresAt.toISOString() }
					},
					subscriptionSchema
				)
			),
		deleteSubscription: async (access, subscriptionId) => {
			const deleted = await fetchGraph(
				deps,
				'deleteSubscription',
				access.accessToken,
				{ method: 'DELETE', path: `/subscriptions/${encodeURIComponent(subscriptionId)}` },
				z.unknown()
			);
			return deleted.ok ? { ok: true, value: null } : toAdapterFailure(deleted.status);
		},
		readMessage: async (access, chatId, messageId) => {
			const message = await fetchGraph(
				deps,
				'readMessage',
				access.accessToken,
				{
					method: 'GET',
					path: `/chats/${encodeURIComponent(chatId)}/messages/${encodeURIComponent(messageId)}`
				},
				messageSchema
			);
			if (!message.ok) return toAdapterFailure(message.status);
			const { id, from, body, eventDetail } = message.value;
			const user = from?.user ?? null;
			return {
				ok: true,
				value: {
					id,
					chatId,
					// Without the tenant of its sender, a message is taken to come from the tenant the
					// link reads it in.
					sender:
						user === null
							? null
							: { tenantId: user.tenantId ?? access.tenantId, teamsUserId: user.id },
					isSystemEvent: eventDetail !== null && eventDetail !== undefined,
					body
				} satisfies TeamsMessage
			};
		},
		listMembers: async (access, chatId) => {
			const path = `/chats/${encodeURIComponent(chatId)}`;
			const chat = await fetchGraph(
				deps,
				'listMembers',
				access.accessToken,
				{ method: 'GET', path },
				chatSchema
			);
			if (!chat.ok) return toAdapterFailure(chat.status);
			// A meeting's chat is not one the bridge reads.
			const { chatType } = chat.value;
			if (!isChatType(chatType)) return UNSUPPORTED;
			const members = await fetchGraphItems(
				deps,
				'listMembers',
				access.accessToken,
				{ method: 'GET', path: `${path}/members` },
				memberSchema
			);
			if (!members.ok) return toAdapterFailure(members.status);
			// Without each member's user id and tenant, the bridge could not tell whether it bridges
			// the chat.
			const named = members.value.flatMap(toChatMember);
			if (named.length < members.value.length) return UNSUPPORTED;
			return { ok: true, value: { chatType, members: named } };
		},
		isHealthy: async () => {
			try {
				const response = await fetch(DISCOVERY_URL, {
					signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS)
				});
				return response.ok;
			} catch {
				return false;
			}
		}
	};
}

function toChatMember(member: z.output<typeof memberSchema>): ChatMember[] {
	const { userId, tenantId, displayName } = member;
	if (userId === null || userId === undefined || tenantId === null || tenantId === undefined) {
		return [];
	}
	return [{ tenantId, teamsUserId: userId, displayName: displayName ?? '' }];
}

function toSubscriptionResult(answer: MicrosoftAnswer<Subscription>): AdapterResult<Subscription> {
	return answer.ok ? answer : toAdapterFailure(answer.status);
}
