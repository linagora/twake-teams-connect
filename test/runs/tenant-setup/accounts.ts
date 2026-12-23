import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

import { defineCommand, RunProblem, type Command, type RunContext } from './command.js';
import { describeCall, type Call } from './microsoft.js';
import { makeRecord } from './results.js';
import type { Session } from './sessions.js';
import { APP_NAMES, type AppName } from './settings.js';
import { objectId, opaqueId, pickOne, recordCall, requireApp, sessionName } from './steps.js';

// The role of an app that gives its users access and nothing more: "If the resource application
// hasn't declared any app roles, a default app role ID of 00000000-0000-0000-0000-000000000000 can
// be specified" (appRoleAssignment resource type, updated 2025-05-23, read 2026-12-22).
const DEFAULT_ACCESS = '00000000-0000-0000-0000-000000000000';
const INVITATION_STATUSES = ['PendingAcceptance', 'Completed', 'InProgress', 'Error'] as const;
const USER_TYPES = ['Member', 'Guest'] as const;
const EXTERNAL_USER_STATES = ['PendingAcceptance', 'Accepted'] as const;

const servicePrincipalSchema = z.object({
	id: objectId,
	appRoleAssignmentRequired: z.boolean().optional()
});
const servicePrincipalsSchema = z.object({ value: z.array(servicePrincipalSchema) });
const assignmentSchema = z.object({ id: opaqueId });
const accountsSchema = z.object({ value: z.array(z.object({ id: objectId })) });
const accountStateSchema = z.object({
	userType: z.string().nullish(),
	externalUserState: z.string().nullish(),
	accountEnabled: z.boolean().nullish()
});
const invitationSchema = z.object({
	status: z.string().optional(),
	inviteRedeemUrl: z.string().optional(),
	invitedUser: z.object({ id: objectId })
});

const appArgument = z.enum(APP_NAMES).default('bridge');

export const accountCommands: readonly Command[] = [
	defineCommand({
		name: 'require-assignment',
		help:
			"Makes sure an app has a service principal in the session's tenant that requires an assignment, " +
			'creating it or patching it. Arguments: session, app (default bridge).',
		args: z.strictObject({ session: sessionName, app: appArgument }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const found = await fetchServicePrincipal(context, session, args.app);
			const service = found.service;
			recordCall(context, 'require-assignment', 'find', session, found.call, {
				ids: service === null ? {} : { servicePrincipalId: service.id },
				facts: {
					app: args.app,
					found: found.call.result.ok ? service !== null : null,
					appRoleAssignmentRequired: service?.appRoleAssignmentRequired ?? null,
					...(service?.appRoleAssignmentRequired === true ? { changed: false } : {})
				}
			});
			if (!found.call.result.ok) return;
			const { clientId } = requireApp(context, args.app).client;
			if (service === null) {
				const call = await context.calls.graph(
					session,
					{
						method: 'POST',
						path: '/servicePrincipals',
						body: { appId: clientId, appRoleAssignmentRequired: true }
					},
					servicePrincipalSchema
				);
				const made = call.result.ok ? call.result.value : null;
				recordCall(context, 'require-assignment', 'create', session, call, {
					...(made === null
						? {}
						: {
								ids: { servicePrincipalId: made.id },
								facts: {
									app: args.app,
									appRoleAssignmentRequired: made.appRoleAssignmentRequired ?? null
								},
								created: [{ kind: 'servicePrincipal', id: made.id }]
							})
				});
			} else if (service.appRoleAssignmentRequired !== true) {
				const call = await context.calls.graph(
					session,
					{
						method: 'PATCH',
						path: `/servicePrincipals/${service.id}`,
						body: { appRoleAssignmentRequired: true }
					},
					z.unknown()
				);
				recordCall(context, 'require-assignment', 'require', session, call, {
					ids: { servicePrincipalId: service.id },
					facts: { app: args.app, appRoleAssignmentRequired: call.result.ok ? true : null }
				});
			}
		}
	}),
	defineCommand({
		name: 'assign',
		help:
			"Assigns an account to an app's service principal, with the default access. Graph refused the assignment of a guest account invited seconds before, " +
			'with 400 Request_BadRequest, and accepted it later (docs/test-report.md, 2026-12-17): the command tries again at that refusal alone, for retrySeconds at most, and records each try. ' +
			'Arguments: session, userId, app (default bridge), servicePrincipalId, retrySeconds (default 60), intervalSeconds (default 5).',
		args: z.strictObject({
			session: sessionName,
			userId: objectId,
			app: appArgument,
			servicePrincipalId: objectId.optional(),
			retrySeconds: z.number().int().min(0).max(300).default(60),
			intervalSeconds: z.number().int().min(1).max(60).default(5)
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			let servicePrincipalId = args.servicePrincipalId ?? null;
			if (servicePrincipalId === null) {
				const found = await fetchServicePrincipal(context, session, args.app);
				recordCall(context, 'assign', 'find', session, found.call, {
					ids: found.service === null ? {} : { servicePrincipalId: found.service.id },
					facts: { app: args.app, found: found.call.result.ok ? found.service !== null : null }
				});
				if (!found.call.result.ok) return;
				if (found.service === null) {
					throw new RunProblem(
						'The app has no service principal in this tenant: run require-assignment first'
					);
				}
				servicePrincipalId = found.service.id;
			}
			const deadline = Date.now() + args.retrySeconds * 1_000;
			for (let attempt = 1; ; attempt += 1) {
				const call = await context.calls.graph(
					session,
					{
						method: 'POST',
						path: `/servicePrincipals/${servicePrincipalId}/appRoleAssignedTo`,
						body: {
							principalId: args.userId,
							resourceId: servicePrincipalId,
							appRoleId: DEFAULT_ACCESS
						}
					},
					assignmentSchema
				);
				const assignment = call.result.ok ? call.result.value : null;
				recordCall(context, 'assign', `assign-${attempt}`, session, call, {
					ids: {
						servicePrincipalId,
						userId: args.userId,
						...(assignment === null ? {} : { assignmentId: assignment.id })
					},
					...(assignment === null
						? {}
						: {
								created: [{ kind: 'assignment', id: assignment.id, parent: servicePrincipalId }]
							})
				});
				if (!isTooEarly(call) || Date.now() + args.intervalSeconds * 1_000 > deadline) return;
				await sleep(args.intervalSeconds * 1_000);
			}
		}
	}),
	defineCommand({
		name: 'find-app',
		help:
			"Finds an app's service principal in the session's tenant, which a consent makes, and changes nothing. " +
			'Arguments: session, app (default bridge).',
		args: z.strictObject({ session: sessionName, app: appArgument }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const found = await fetchServicePrincipal(context, session, args.app);
			recordCall(context, 'find-app', null, session, found.call, {
				ids: found.service === null ? {} : { servicePrincipalId: found.service.id },
				facts: {
					app: args.app,
					found: found.call.result.ok ? found.service !== null : null,
					appRoleAssignmentRequired: found.service?.appRoleAssignmentRequired ?? null
				}
			});
		}
	}),
	defineCommand({
		name: 'find-account',
		help: "Looks an account up by its address in the session's tenant. Arguments: session, address, by (mail or userPrincipalName).",
		args: z.strictObject({
			session: sessionName,
			address: z.email(),
			by: z.enum(['mail', 'userPrincipalName']).default('mail')
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'GET',
					path: '/users',
					query: { $filter: `${args.by} eq '${args.address.replaceAll("'", "''")}'`, $select: 'id' }
				},
				accountsSchema
			);
			const accounts = call.result.ok ? call.result.value.value : null;
			const only = accounts?.length === 1 ? accounts[0] : undefined;
			recordCall(context, 'find-account', null, session, call, {
				ids: only === undefined ? {} : { userId: only.id },
				facts: {
					by: args.by,
					found: accounts === null ? null : accounts.length > 0,
					count: accounts?.length ?? null
				}
			});
		}
	}),
	defineCommand({
		name: 'account-state',
		help:
			'Reads whether an account is a guest, whether its invitation is pending or accepted, and whether it is enabled. ' +
			'Arguments: session, userId.',
		args: z.strictObject({ session: sessionName, userId: objectId }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'GET',
					path: `/users/${args.userId}`,
					query: { $select: 'id,userType,externalUserState,accountEnabled' }
				},
				accountStateSchema
			);
			const state = call.result.ok ? call.result.value : null;
			recordCall(context, 'account-state', null, session, call, {
				ids: { userId: args.userId },
				facts:
					state === null
						? {}
						: {
								userType: pickOne(USER_TYPES, state.userType ?? undefined),
								externalUserState: pickOne(
									EXTERNAL_USER_STATES,
									state.externalUserState ?? undefined
								),
								accountEnabled: state.accountEnabled ?? null
							}
			});
		}
	}),
	defineCommand({
		name: 'invite',
		help:
			"Invites an address to the session's tenant as a guest, without the email Microsoft sends. " +
			'Arguments: session, address, displayName, redirectUrl.',
		args: z.strictObject({
			session: sessionName,
			address: z.email(),
			displayName: z.string().min(1).max(100).default('Run guest'),
			redirectUrl: z.url().optional()
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'POST',
					path: '/invitations',
					body: {
						invitedUserEmailAddress: args.address,
						invitedUserDisplayName: args.displayName,
						inviteRedirectUrl:
							args.redirectUrl ??
							`https://myapps.microsoft.com/${session.tenantId === null ? '' : `?tenantid=${session.tenantId}`}`,
						sendInvitationMessage: false
					}
				},
				invitationSchema
			);
			const invitation = call.result.ok ? call.result.value : null;
			if (invitation?.inviteRedeemUrl !== undefined) {
				context.redemptionUrls.set(invitation.invitedUser.id, invitation.inviteRedeemUrl);
			}
			recordCall(context, 'invite', null, session, call, {
				...(invitation === null
					? {}
					: {
							ids: { userId: invitation.invitedUser.id },
							facts: {
								status: pickOne(INVITATION_STATUSES, invitation.status),
								redeemUrlPresent: invitation.inviteRedeemUrl !== undefined
							},
							created: [{ kind: 'guest', id: invitation.invitedUser.id }]
						})
			});
		}
	}),
	defineCommand({
		name: 'redemption-url',
		help:
			'Asks the maintainer to open the redemption URL of an invitation the run made, as the invited account. ' +
			'Arguments: userId, as.',
		args: z.strictObject({
			userId: objectId,
			as: z.string().min(1).max(200).default('the invited account')
		}),
		run: async (context, args) => {
			const url = context.redemptionUrls.get(args.userId);
			if (url === undefined) {
				throw new RunProblem(
					'The run holds no redemption URL for this account: only an invitation it made gives one'
				);
			}
			context.askToOpen({
				command: 'redemption-url',
				url,
				instruction: `Open this address in a private browser window, as ${args.as}, to redeem the invitation.`
			});
			context.results.record(
				makeRecord('redemption-url', { ids: { userId: args.userId }, facts: { shown: true } })
			);
		}
	}),
	defineCommand({
		name: 'delete-account',
		help: "Deletes an account of the session's tenant, as the cleanup of a guest. Arguments: session, userId.",
		args: z.strictObject({ session: sessionName, userId: objectId }),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{ method: 'DELETE', path: `/users/${args.userId}` },
				z.unknown()
			);
			recordCall(context, 'delete-account', null, session, call, {
				ids: { userId: args.userId },
				...(call.result.ok ? { deleted: [{ kind: 'guest', id: args.userId }] } : {})
			});
		}
	})
];

// Whether Graph refused as it did for an account invited two seconds before, and accepted 22 seconds
// later (docs/test-report.md, run of 2026-12-17).
function isTooEarly(call: Call<unknown>): boolean {
	const { status, errorCode } = describeCall(call);
	return status === 400 && errorCode === 'Request_BadRequest';
}

export interface FoundServicePrincipal {
	readonly call: Call<z.output<typeof servicePrincipalsSchema>>;
	readonly service: z.output<typeof servicePrincipalSchema> | null;
}

// The service principal an app of the run has in the session's tenant, if consent or the run made one.
async function fetchServicePrincipal(
	context: RunContext,
	session: Session,
	appName: AppName
): Promise<FoundServicePrincipal> {
	return fetchServicePrincipalOf(context, session, requireApp(context, appName).client.clientId);
}

// The service principal of any app in the session's tenant, by the app's id.
export async function fetchServicePrincipalOf(
	context: RunContext,
	session: Session,
	clientId: string
): Promise<FoundServicePrincipal> {
	const call = await context.calls.graph(
		session,
		{
			method: 'GET',
			path: '/servicePrincipals',
			query: {
				$filter: `appId eq '${clientId}'`,
				$select: 'id,appId,appRoleAssignmentRequired'
			}
		},
		servicePrincipalsSchema
	);
	return { call, service: call.result.ok ? (call.result.value.value[0] ?? null) : null };
}
