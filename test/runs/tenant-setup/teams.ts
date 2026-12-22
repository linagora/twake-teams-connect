import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

import { defineCommand, type Command } from './command.js';
import { isGuid } from './scrub.js';
import { objectId, pickOne, recordCall, sessionName } from './steps.js';

const OPERATION_STATUSES = ['notStarted', 'inProgress', 'succeeded', 'failed'] as const;
const MEMBER_ROLES = z.array(z.enum(['owner', 'guest'])).default([]);

// A team's creation answers "202 Accepted" and its Location header holds the operation, as
// /teams('{team id}')/operations('{id}') (Create team, updated 2026-12-05, read 2026-12-22).
const OPERATION_LOCATION = /teams\('([0-9a-f-]{36})'\)\/operations\('([0-9a-f-]{36})'\)/i;

const operationSchema = z.object({ status: z.string() });
const membersSchema = z.object({
	userId: z.string().nullish(),
	roles: z.array(z.string()).default([])
});

export const teamCommands: readonly Command[] = [
	defineCommand({
		name: 'create-team',
		help:
			"Creates the guests' team from the standard template, in the session's tenant: Graph answers 202 with an operation. " +
			'Arguments: session, name.',
		args: z.strictObject({
			session: sessionName,
			name: z.string().min(1).max(100).default('Tenant setup run')
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: '/teams',
					body: {
						'template@odata.bind': "https://graph.microsoft.com/v1.0/teamsTemplates('standard')",
						displayName: args.name
					}
				},
				z.unknown()
			);
			const match = call.result.ok ? OPERATION_LOCATION.exec(call.answer?.location ?? '') : null;
			const teamId = match?.[1]?.toLowerCase();
			const operationId = match?.[2]?.toLowerCase();
			recordCall(context, 'create-team', null, session, call, {
				facts: { locationRead: teamId !== undefined },
				...(teamId === undefined || operationId === undefined
					? {}
					: {
							ids: { teamId, operationId },
							created: [{ kind: 'team', id: teamId }]
						})
			});
		}
	}),
	defineCommand({
		name: 'team-operation',
		help:
			"Reads the operation a team's creation returned, once or until it ends. " +
			'Arguments: session, teamId, operationId, waitSeconds, intervalSeconds.',
		args: z.strictObject({
			session: sessionName,
			teamId: objectId,
			operationId: objectId,
			waitSeconds: z.number().int().min(0).max(600).default(0),
			intervalSeconds: z.number().int().min(1).max(60).default(3)
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const deadline = Date.now() + args.waitSeconds * 1_000;
			for (let poll = 1; ; poll += 1) {
				const call = await context.calls.graph(
					session,
					{ method: 'GET', path: `/teams/${args.teamId}/operations/${args.operationId}` },
					operationSchema
				);
				const status = call.result.ok
					? pickOne(OPERATION_STATUSES, call.result.value.status)
					: null;
				recordCall(context, 'team-operation', `poll-${poll}`, session, call, {
					ids: { teamId: args.teamId, operationId: args.operationId },
					facts: { operationStatus: status }
				});
				const isRunning = status === 'notStarted' || status === 'inProgress';
				if (!isRunning || Date.now() + args.intervalSeconds * 1_000 > deadline) return;
				await sleep(args.intervalSeconds * 1_000);
			}
		}
	}),
	defineCommand({
		name: 'team-members',
		help: "Lists a team's members by account id, owners apart. Arguments: session, teamId.",
		args: z.strictObject({ session: sessionName, teamId: objectId }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graphItems(
				session,
				{ method: 'GET', path: `/teams/${args.teamId}/members` },
				membersSchema
			);
			const members = call.result.ok ? call.result.value : null;
			const idsOf = (isWanted: (roles: readonly string[]) => boolean): string[] =>
				(members ?? [])
					.filter(({ roles }) => isWanted(roles))
					.flatMap(({ userId }) => (isGuid(userId) ? [userId.toLowerCase()] : []));
			recordCall(context, 'team-members', null, session, call, {
				...(members === null
					? {}
					: {
							ids: {
								teamId: args.teamId,
								owners: idsOf((roles) => roles.includes('owner')),
								members: idsOf((roles) => !roles.includes('owner'))
							},
							facts: {
								count: members.length,
								guestCount: members.filter(({ roles }) => roles.includes('guest')).length
							}
						})
			});
		}
	}),
	defineCommand({
		name: 'add-to-team',
		help: 'Adds an account to a team, as a member unless roles say otherwise. Arguments: session, teamId, userId, roles.',
		args: z.strictObject({
			session: sessionName,
			teamId: objectId,
			userId: objectId,
			roles: MEMBER_ROLES
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: `/teams/${args.teamId}/members`,
					body: {
						'@odata.type': '#microsoft.graph.aadUserConversationMember',
						roles: args.roles,
						'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${args.userId}')`
					}
				},
				z.unknown()
			);
			recordCall(context, 'add-to-team', null, session, call, {
				ids: { teamId: args.teamId, userId: args.userId },
				facts: { roles: args.roles }
			});
		}
	}),
	defineCommand({
		name: 'create-chat',
		help:
			'Creates a 1:1 chat between two accounts in the session, and keeps no id of the chat. ' +
			'Arguments: session, members (two of userId and roles).',
		args: z.strictObject({
			session: sessionName,
			members: z.array(z.strictObject({ userId: objectId, roles: MEMBER_ROLES })).length(2)
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: '/chats',
					body: {
						chatType: 'oneOnOne',
						members: args.members.map(({ userId, roles }) => ({
							'@odata.type': '#microsoft.graph.aadUserConversationMember',
							roles,
							'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${userId}')`
						}))
					}
				},
				z.unknown()
			);
			recordCall(context, 'create-chat', null, session, call, {
				facts: { memberCount: args.members.length }
			});
		}
	})
];
