import { randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';

import type { FakeResponse, GraphCall, GraphHandler } from './fake-microsoft.js';

// The tenant setup's Graph calls as a fake answers them: a small model of one tenant's service
// principals, accounts and teams, and the permission each call needs. The permissions are the
// fake's own, so that a test can tell which session's token a call carried; they say nothing of
// what Microsoft requires.

export interface FakeGraph {
	readonly handler: GraphHandler;
	// An app that already has a service principal in the tenant, as a consent makes it.
	seedServicePrincipal(
		tenantId: string,
		service: { readonly appId: string; readonly appRoleAssignmentRequired: boolean }
	): string;
	// A guest redeems its invitation: its state is no longer pending.
	acceptInvitation(userId: string): void;
	// Graph refuses the next assignments with `400 Request_BadRequest`, as it did for an account
	// invited seconds before (docs/test-report.md, 2026-12-17), and then accepts them.
	refuseNextAssignments(count: number): void;
	// The redemption URL a new invitation gives, which no output may hold except where the run is asked
	// for it.
	readonly redemptionUrls: readonly string[];
	// The chat ids the fake gave, which look like email addresses and which no output may hold.
	readonly chatIds: readonly string[];
	// A chat that a member started in Teams, which the run did not create.
	seedChat(
		tenantId: string,
		chat: {
			readonly chatType: string;
			readonly memberIds: readonly string[];
			readonly lastUpdatedDateTime: string;
		}
	): string;
	// A member writes in a chat, in Teams.
	writeInChat(chatId: string, fromUserId: string, content: string): void;
	// The message ids the fake gave, which no output holds.
	readonly messageIds: readonly string[];
	// The delegated permission grants made through Graph and not deleted.
	readonly grants: readonly Grant[];
}

export interface Grant {
	readonly id: string;
	readonly clientId: string;
	readonly consentType: string;
	readonly resourceId: string;
	readonly scope: string;
}

interface ChatMessage {
	readonly id: string;
	readonly fromUserId: string;
	readonly content: string;
}

interface Chat {
	readonly id: string;
	readonly chatType: string;
	readonly memberIds: readonly string[];
	readonly lastUpdatedDateTime: string;
	readonly messages: ChatMessage[];
}

interface ServicePrincipal {
	readonly id: string;
	readonly appId: string;
	appRoleAssignmentRequired: boolean;
}

interface TeamMember {
	readonly userId: string;
	readonly roles: string[];
}

interface Team {
	readonly id: string;
	readonly operationId: string;
	polls: number;
	readonly members: TeamMember[];
}

interface Account {
	readonly id: string;
	readonly mail: string;
	readonly displayName: string;
	externalUserState: 'PendingAcceptance' | 'Accepted';
}

interface Tenant {
	readonly servicePrincipals: ServicePrincipal[];
	readonly accounts: Account[];
	readonly teams: Team[];
	readonly chats: Chat[];
}

const REFUSED_FOR = 'alice.fixture@fixture.invalid';

// What the fake reads of the bodies it is sent: a call whose body is not this is a bad request.
const bodies = {
	servicePrincipal: z.object({ appId: z.string(), appRoleAssignmentRequired: z.boolean() }),
	assignment: z.object({ principalId: z.string(), resourceId: z.string(), appRoleId: z.string() }),
	invitation: z.object({
		invitedUserEmailAddress: z.string(),
		invitedUserDisplayName: z.string().optional()
	}),
	member: z.object({ roles: z.array(z.string()), 'user@odata.bind': z.string() }),
	chat: z.object({
		chatType: z.string(),
		members: z.array(z.object({ roles: z.array(z.string()), 'user@odata.bind': z.string() }))
	}),
	message: z.object({ body: z.object({ contentType: z.string(), content: z.string() }) }),
	grant: z.strictObject({
		clientId: z.string(),
		consentType: z.string(),
		resourceId: z.string(),
		scope: z.string()
	})
};
const BAD_REQUEST: FakeResponse = { status: 400, body: { error: { code: 'BadRequest' } } };

export function makeFakeGraph(): FakeGraph {
	const tenants = new Map<string, Tenant>();
	const redemptionUrls: string[] = [];
	const chatIds: string[] = [];
	const messageIds: string[] = [];
	const grants: Grant[] = [];
	const assignments = { refusals: 0 };
	const tenantOf = (tenantId: string): Tenant => {
		const found = tenants.get(tenantId);
		if (found !== undefined) return found;
		const created: Tenant = { servicePrincipals: [], accounts: [], teams: [], chats: [] };
		tenants.set(tenantId, created);
		return created;
	};

	const handler: GraphHandler = (call) => {
		const { bearer } = call;
		if (bearer === null) return null;
		const tenant = tenantOf(bearer.person.tenantId);
		const needs = (...scopes: string[]): FakeResponse | null =>
			scopes.some((scope) => bearer.scopes.includes(scope))
				? null
				: {
						status: 403,
						body: {
							error: {
								code: 'Authorization_RequestDenied',
								message: `Insufficient privileges to complete the operation for ${REFUSED_FOR}.`
							}
						}
					};
		return (
			answerServicePrincipals(call, tenant, needs, assignments) ??
			answerAccounts(call, tenant, needs, redemptionUrls) ??
			answerTeams(call, tenant, needs) ??
			answerChats(call, tenant, needs, { chatIds, messageIds }) ??
			answerGrants(call, needs, grants) ??
			answerDeletions(call, tenant, needs)
		);
	};

	return {
		handler,
		redemptionUrls,
		chatIds,
		messageIds,
		grants,
		seedChat: (tenantId, chat) => {
			const id = makeChatId(chat.chatType);
			chatIds.push(id);
			tenantOf(tenantId).chats.push({ id, ...chat, messages: [] });
			return id;
		},
		writeInChat: (chatId, fromUserId, content) => {
			const chat = [...tenants.values()]
				.flatMap((tenant) => tenant.chats)
				.find(({ id }) => id === chatId);
			if (chat === undefined) throw new Error('The fake holds no such chat');
			const id = randomBytes(8).toString('hex');
			messageIds.push(id);
			chat.messages.push({ id, fromUserId, content });
		},
		refuseNextAssignments: (count) => {
			assignments.refusals = count;
		},
		acceptInvitation: (userId) => {
			for (const tenant of tenants.values()) {
				for (const account of tenant.accounts) {
					if (account.id === userId) account.externalUserState = 'Accepted';
				}
			}
		},
		seedServicePrincipal: (tenantId, service) => {
			const id = randomUUID();
			tenantOf(tenantId).servicePrincipals.push({ id, ...service });
			return id;
		}
	};
}

type Needs = (...scopes: string[]) => FakeResponse | null;

function answerServicePrincipals(
	call: GraphCall,
	tenant: Tenant,
	needs: Needs,
	assignments: { refusals: number }
): FakeResponse | null {
	const { method, path } = call;
	if (path === '/servicePrincipals' && method === 'GET') {
		const refused = needs('Application.Read.All', 'Application.ReadWrite.All');
		if (refused !== null) return refused;
		const appId = /appId eq '([^']+)'/.exec(call.query['$filter'] ?? '')?.[1];
		return {
			status: 200,
			body: { value: tenant.servicePrincipals.filter((service) => service.appId === appId) }
		};
	}
	if (path === '/servicePrincipals' && method === 'POST') {
		const refused = needs('Application.ReadWrite.All');
		if (refused !== null) return refused;
		const body = bodies.servicePrincipal.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		const service = { id: randomUUID(), ...body.data };
		tenant.servicePrincipals.push(service);
		return { status: 201, body: service };
	}
	const one = /^\/servicePrincipals\/([^/]+)$/.exec(path);
	if (one !== null && method === 'PATCH') {
		const refused = needs('Application.ReadWrite.All');
		if (refused !== null) return refused;
		const service = tenant.servicePrincipals.find(({ id }) => id === one[1]);
		if (service === undefined)
			return { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } };
		Object.assign(service, call.body);
		return { status: 204 };
	}
	if (one !== null && method === 'GET') {
		const refused = needs('Application.Read.All', 'Application.ReadWrite.All');
		if (refused !== null) return refused;
		const service = tenant.servicePrincipals.find(({ id }) => id === one[1]);
		return service === undefined
			? { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } }
			: { status: 200, body: service };
	}
	const assignment = /^\/servicePrincipals\/([^/]+)\/appRoleAssignedTo$/.exec(path);
	if (assignment !== null && method === 'POST') {
		const refused = needs('AppRoleAssignment.ReadWrite.All');
		if (refused !== null) return refused;
		const body = bodies.assignment.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		if (assignments.refusals > 0) {
			assignments.refusals -= 1;
			return { status: 400, body: { error: { code: 'Request_BadRequest' } } };
		}
		return { status: 201, body: { id: randomBytes(24).toString('base64url'), ...body.data } };
	}
	return null;
}

function answerAccounts(
	call: GraphCall,
	tenant: Tenant,
	needs: Needs,
	redemptionUrls: string[]
): FakeResponse | null {
	const { method, path } = call;
	if (path === '/users' && method === 'GET') {
		const refused = needs('User.ReadBasic.All', 'User.ReadWrite.All');
		if (refused !== null) return refused;
		const mail = /mail eq '([^']+)'/.exec(call.query['$filter'] ?? '')?.[1];
		return {
			status: 200,
			body: {
				value: tenant.accounts.filter((account) => account.mail === mail).map(({ id }) => ({ id }))
			}
		};
	}
	const one = /^\/users\/([^/]+)$/.exec(path);
	if (one !== null && method === 'GET') {
		const refused = needs('User.ReadWrite.All', 'User.Read.All');
		if (refused !== null) return refused;
		const account = tenant.accounts.find(({ id }) => id === one[1]);
		// More than the call selects, as a server that ignores $select would send: the run keeps none of it.
		return account === undefined
			? { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } }
			: {
					status: 200,
					body: {
						id: account.id,
						userType: 'Guest',
						externalUserState: account.externalUserState,
						accountEnabled: true,
						mail: account.mail,
						displayName: account.displayName
					}
				};
	}
	if (path === '/invitations' && method === 'POST') {
		const refused = needs('User.Invite.All');
		if (refused !== null) return refused;
		const body = bodies.invitation.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		const id = randomUUID();
		tenant.accounts.push({
			id,
			mail: body.data.invitedUserEmailAddress,
			displayName: body.data.invitedUserDisplayName ?? 'Fixture Account',
			externalUserState: 'PendingAcceptance'
		});
		const redemptionUrl = `https://login.fixture.invalid/redeem?ticket=${randomBytes(16).toString('hex')}`;
		redemptionUrls.push(redemptionUrl);
		return {
			status: 201,
			body: {
				id: randomUUID(),
				status: 'PendingAcceptance',
				inviteRedeemUrl: redemptionUrl,
				invitedUser: { id }
			}
		};
	}
	return null;
}

function answerTeams(call: GraphCall, tenant: Tenant, needs: Needs): FakeResponse | null {
	const { method, path, bearer } = call;
	if (path === '/teams' && method === 'POST') {
		const refused = needs('Team.Create');
		if (refused !== null || bearer === null) return refused;
		const team: Team = {
			id: randomUUID(),
			operationId: randomUUID(),
			polls: 0,
			// What a team made in a signed-in user's session has: the user, as its owner.
			members: [{ userId: bearer.person.userId, roles: ['owner'] }]
		};
		tenant.teams.push(team);
		return {
			status: 202,
			headers: {
				location: `/teams('${team.id}')/operations('${team.operationId}')`,
				'content-location': `/teams('${team.id}')`
			}
		};
	}
	const operation = /^\/teams\/([^/]+)\/operations\/([^/]+)$/.exec(path);
	if (operation !== null && method === 'GET') {
		const refused = needs('TeamSettings.Read.All');
		if (refused !== null) return refused;
		const team = tenant.teams.find(({ id }) => id === operation[1]);
		if (team === undefined) return { status: 404, body: { error: { code: 'NotFound' } } };
		team.polls += 1;
		return {
			status: 200,
			body: {
				id: team.operationId,
				operationType: 'createTeam',
				status: team.polls < 2 ? 'inProgress' : 'succeeded',
				targetResourceId: team.id
			}
		};
	}
	const members = /^\/teams\/([^/]+)\/members$/.exec(path);
	if (members !== null && method === 'GET') {
		const refused = needs('TeamMember.Read.All');
		if (refused !== null) return refused;
		const team = tenant.teams.find(({ id }) => id === members[1]);
		return team === undefined
			? { status: 404, body: { error: { code: 'NotFound' } } }
			: {
					status: 200,
					body: { value: team.members.map((member) => ({ id: randomUUID(), ...member })) }
				};
	}
	if (members !== null && method === 'POST') {
		const refused = needs('TeamMember.ReadWriteNonOwnerRole.All');
		if (refused !== null) return refused;
		const team = tenant.teams.find(({ id }) => id === members[1]);
		const body = bodies.member.safeParse(call.body);
		const userId = body.success
			? /users\('([^']+)'\)/.exec(body.data['user@odata.bind'])?.[1]
			: undefined;
		if (!body.success || team === undefined || userId === undefined) return BAD_REQUEST;
		team.members.push({ userId, roles: body.data.roles });
		return { status: 201, body: { id: randomUUID(), userId, roles: body.data.roles } };
	}
	return null;
}

// A chat's id as Teams gives one, which looks like an address.
function makeChatId(chatType: string): string {
	const suffix = chatType === 'oneOnOne' ? 'unq.gbl.spaces' : 'thread.v2';
	return `19:${randomBytes(8).toString('hex')}@${suffix}`;
}

const NOT_FOUND: FakeResponse = { status: 404, body: { error: { code: 'NotFound' } } };

// The chats of the signed-in account: those it creates, lists, reads and writes in, as a member.
function answerChats(
	call: GraphCall,
	tenant: Tenant,
	needs: Needs,
	given: { readonly chatIds: string[]; readonly messageIds: string[] }
): FakeResponse | null {
	const { method, path, bearer } = call;
	if (bearer === null) return null;
	const me = bearer.person.userId;
	if (path === '/chats' && method === 'POST') {
		const refused = needs('Chat.Create');
		if (refused !== null) return refused;
		const body = bodies.chat.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		const memberIds = body.data.members.flatMap(
			(member) => /users\('([^']+)'\)/.exec(member['user@odata.bind'])?.[1] ?? []
		);
		if (!memberIds.includes(me)) return { status: 403, body: { error: { code: 'Forbidden' } } };
		const id = makeChatId(body.data.chatType);
		given.chatIds.push(id);
		tenant.chats.push({
			id,
			chatType: body.data.chatType,
			memberIds,
			lastUpdatedDateTime: new Date().toISOString(),
			messages: []
		});
		return {
			status: 201,
			headers: { location: `/chats('${id}')` },
			body: { id, chatType: body.data.chatType }
		};
	}
	if (path === '/me/chats' && method === 'GET') {
		const refused = needs('Chat.Read', 'Chat.ReadWrite');
		if (refused !== null) return refused;
		const mine = tenant.chats.filter(({ memberIds }) => memberIds.includes(me));
		return {
			status: 200,
			body: {
				value: mine.map(({ id, chatType, lastUpdatedDateTime }) => ({
					id,
					chatType,
					lastUpdatedDateTime
				}))
			}
		};
	}
	const messages = /^\/chats\/([^/]+)\/messages$/.exec(path);
	if (messages === null) return null;
	const chat = tenant.chats.find(({ id }) => id === messages[1]);
	if (chat === undefined || !chat.memberIds.includes(me)) return NOT_FOUND;
	if (method === 'GET') {
		const refused = needs('Chat.Read', 'Chat.ReadWrite');
		if (refused !== null) return refused;
		// Newest first, as Graph lists a chat's messages.
		return {
			status: 200,
			body: {
				value: [...chat.messages].reverse().map(({ id, fromUserId, content }) => ({
					id,
					messageType: 'message',
					from: { user: { id: fromUserId } },
					body: { contentType: 'text', content }
				}))
			}
		};
	}
	if (method === 'POST') {
		const refused = needs('ChatMessage.Send', 'Chat.ReadWrite');
		if (refused !== null) return refused;
		const body = bodies.message.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		const id = randomBytes(8).toString('hex');
		given.messageIds.push(id);
		chat.messages.push({ id, fromUserId: me, content: body.data.body.content });
		return { status: 201, body: { id } };
	}
	return null;
}

// The delegated permission grants that a session with `DelegatedPermissionGrant.ReadWrite.All` makes
// and deletes.
function answerGrants(call: GraphCall, needs: Needs, grants: Grant[]): FakeResponse | null {
	const { method, path } = call;
	if (path === '/oauth2PermissionGrants' && method === 'POST') {
		const refused = needs('DelegatedPermissionGrant.ReadWrite.All');
		if (refused !== null) return refused;
		const body = bodies.grant.safeParse(call.body);
		if (!body.success) return BAD_REQUEST;
		const grant: Grant = { id: randomBytes(24).toString('base64url'), ...body.data };
		grants.push(grant);
		return { status: 201, body: grant };
	}
	const one = /^\/oauth2PermissionGrants\/([^/]+)$/.exec(path);
	if (one === null || method !== 'DELETE') return null;
	const refused = needs('DelegatedPermissionGrant.ReadWrite.All');
	if (refused !== null) return refused;
	const index = grants.findIndex(({ id }) => id === one[1]);
	if (index === -1) return { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } };
	grants.splice(index, 1);
	return { status: 204 };
}

function answerDeletions(call: GraphCall, tenant: Tenant, needs: Needs): FakeResponse | null {
	if (call.method !== 'DELETE') return null;
	const account = /^\/users\/([^/]+)$/.exec(call.path);
	if (account !== null) {
		const refused = needs('User.ReadWrite.All', 'User.DeleteRestore.All');
		if (refused !== null) return refused;
		const index = tenant.accounts.findIndex(({ id }) => id === account[1]);
		if (index === -1) return { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } };
		tenant.accounts.splice(index, 1);
		return { status: 204 };
	}
	const team = /^\/groups\/([^/]+)$/.exec(call.path);
	if (team !== null) {
		const refused = needs('Group.ReadWrite.All');
		if (refused !== null) return refused;
		const index = tenant.teams.findIndex(({ id }) => id === team[1]);
		if (index === -1) return { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } };
		tenant.teams.splice(index, 1);
		return { status: 204 };
	}
	const service = /^\/servicePrincipals\/([^/]+)$/.exec(call.path);
	if (service !== null) {
		const refused = needs('Application.ReadWrite.All');
		if (refused !== null) return refused;
		const index = tenant.servicePrincipals.findIndex(({ id }) => id === service[1]);
		if (index === -1) return { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } };
		tenant.servicePrincipals.splice(index, 1);
		return { status: 204 };
	}
	if (/^\/servicePrincipals\/[^/]+\/appRoleAssignedTo\/[^/]+$/.test(call.path)) {
		const refused = needs('AppRoleAssignment.ReadWrite.All');
		return refused ?? { status: 204 };
	}
	return null;
}
