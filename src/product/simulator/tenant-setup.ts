import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { readQuery } from './html.js';
import type { InvitationBlock, SimulatedEnterpriseApplication } from './directory.js';
import type { EntraRole, SetupCall, SimulatedMicrosoft, SimulatedUser } from './microsoft.js';

// What a tenant setup asks of Graph in its tenant admin's session: the tenant's enterprise
// applications and their delegated permission grants, each as Microsoft documents it, with the
// permission it asks for. The pages are cited with their dates and the day they were read: Create
// servicePrincipal (updated 2026-03-14), Delete servicePrincipal (2026-03-14), List a service
// principal's oauth2PermissionGrants (2025-07-23), Create oAuth2PermissionGrant and Update
// oAuth2PermissionGrant (2025-07-23), all read on 2026-12-24, and Create invitation (2025-07-30), read
// on 2026-12-25, and Delete appRoleAssignedTo (updated 2025-09-04) and Delete a user (updated 2025-07-23),
// both read on 2026-12-25. The lookup of an enterprise application
// by its client id is the call that the run of 2026-12-22 to 24 made (test/runs/tenant-setup/accounts.ts).

// Graph's wording of a refusal of a token that lacks the permission.
const FORBIDDEN = {
	code: 'Authorization_RequestDenied',
	message: 'Insufficient privileges to complete the operation.'
} as const;

const READ_APPLICATIONS = [
	'Application.Read.All',
	'Application.ReadWrite.All',
	'Directory.Read.All'
];
const WRITE_APPLICATIONS = ['Application.ReadWrite.All'];
// The grants of an application are read with Directory.Read.All, "least privileged", or with the
// permission that grants them: the run of 2026-12-23 read them with Application.Read.All too
// (docs/research/2026-12-23-tenant-setup-run.md, section 8.2).
const READ_GRANTS = [...READ_APPLICATIONS, 'DelegatedPermissionGrant.ReadWrite.All'];
const WRITE_GRANTS = ['DelegatedPermissionGrant.ReadWrite.All'];
// The accounts are read with "User.ReadBasic.All" at the least (List users, updated 2026-05-14, read
// 2026-12-24); the assignments of an app are read with Application.Read.All and granted with
// AppRoleAssignment.ReadWrite.All, with Application.Read.All beside it (List appRoleAssignedTo,
// updated 2026-05-14, and Grant an appRoleAssignment for a service principal, updated 2025-07-23,
// both read 2026-12-24).
const READ_ACCOUNTS = ['User.ReadBasic.All', 'User.Read.All', 'Directory.Read.All'];
const WRITE_ASSIGNMENTS = ['AppRoleAssignment.ReadWrite.All'];
// An invitation is made with "User.Invite.All" at the least, or with the permissions above it (Create
// invitation, updated 2025-07-30, read 2026-12-25).
const INVITE = ['User.Invite.All', 'User.ReadWrite.All', 'Directory.ReadWrite.All'];
// An account is deleted with "User.ReadWrite.All", the one permission that Microsoft's page names (Delete a
// user, updated 2025-07-23, read 2026-12-25), or with "User.DeleteRestore.All", which the run of 2026-12-23
// showed enough for a guest account (docs/test-report.md).
const DELETE_ACCOUNTS = ['User.DeleteRestore.All', 'User.ReadWrite.All', 'Directory.ReadWrite.All'];

// The roles that Microsoft's pages ask for each kind of change, which the account behind the token holds or
// does not: a token's permissions say what the app may do, and the account's roles what the account may
// (Create servicePrincipal, Update servicePrincipal and Delete servicePrincipal, updated 2026-03-14;
// Create oAuth2PermissionGrant, 2025-07-23; Grant an appRoleAssignment for a service principal, 2025-07-23;
// Create invitation, 2025-07-30; and, for the roles of a user who assigns an app or invites a guest,
// Manage users and groups assignment to an application and Configure external collaboration settings for
// B2B, all read 2026-12-24 and 2026-12-25). A Global Administrator holds the rights of every role.
const CHANGE_APPLICATIONS_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'Cloud Application Administrator',
	'Application Administrator'
];
const GRANT_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'Privileged Role Administrator',
	'Cloud Application Administrator',
	'Application Administrator'
];
const ASSIGN_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'Cloud Application Administrator',
	'Application Administrator',
	'User Administrator'
];
// The roles of which the account holds one to delete a user: "User Administrator" and "Privileged
// Authentication Administrator" (Delete a user, updated 2025-07-23, read 2026-12-25), and the Global
// Administrator holds every role.
const DELETE_ACCOUNT_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'User Administrator',
	'Privileged Authentication Administrator'
];
// Where a tenant's guest invite settings let only the users of specific admin roles invite guests.
const INVITING_ROLES: readonly EntraRole[] = [
	'Global Administrator',
	'Guest Inviter',
	'User Administrator'
];

// Graph gives a collection in pages, each linking the next with `@odata.nextLink`. The simulator's
// page of grants is short, so that a test meets more than one.
const GRANTS_PAGE_SIZE = 10;
const ASSIGNMENTS_PAGE_SIZE = 10;

// The access that an assignment gives where the app defines no role of its own.
const DEFAULT_ACCESS_ROLE = '00000000-0000-0000-0000-000000000000';

const newApplication = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	tags: z.array(z.string()).optional()
});
const newGrant = z.object({
	clientId: z.guid(),
	consentType: z.enum(['AllPrincipals', 'Principal']),
	principalId: z.guid().nullish(),
	resourceId: z.guid(),
	scope: z.string().min(1)
});
const grantChange = z.object({ scope: z.string().min(1) });
const newAssignment = z.object({
	principalId: z.guid(),
	resourceId: z.guid(),
	appRoleId: z.guid()
});
const requirementChange = z.object({ appRoleAssignmentRequired: z.boolean() });
const newInvitation = z.object({
	invitedUserEmailAddress: z.email(),
	inviteRedirectUrl: z.url(),
	invitedUserDisplayName: z.string().min(1).optional(),
	sendInvitationMessage: z.boolean().optional()
});
const invitationBlock = z.object({
	blockedBy: z
		.enum(['guest invite settings', 'cross-tenant access settings', 'unrecognized'])
		.nullable()
});
const guestDelay = z.object({ milliseconds: z.number().int().min(0).max(600_000) });
const newAlias = z.object({ userId: z.guid(), address: z.email() });
const handAssignment = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	userId: z.guid()
});
const handRequirement = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	isRequired: z.boolean()
});
// The filters that a lookup of an account by its address makes: `mail eq '…'` or `userPrincipalName
// eq '…'`, the address quoted with its quotes doubled.
const ACCOUNT_FILTER = /^(mail|userPrincipalName) eq '((?:[^']|'')*)'$/;
const individualGrants = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	count: z.number().int().min(1).max(100)
});
const allAccountsScopes = z.object({
	appId: z.guid().transform((id) => id.toLowerCase()),
	scopes: z.array(z.string().min(1)).min(1)
});
const APP_ID_FILTER = /^appId eq '([0-9a-fA-F-]{36})'$/;

interface Session {
	readonly user: SimulatedUser;
	readonly scopes: readonly string[];
}

// An enterprise application as Graph tells it: its assignment requirement is `appRoleAssignmentRequired`.
function toServicePrincipal(application: SimulatedEnterpriseApplication): object {
	const { assignmentRequired, ...rest } = application;
	return { ...rest, appRoleAssignmentRequired: assignmentRequired };
}

function sendGraphError(
	reply: FastifyReply,
	status: number,
	code: string,
	message: string
): FastifyReply {
	const requestId = randomUUID();
	return reply
		.code(status)
		.header('request-id', requestId)
		.send({
			error: {
				code,
				message,
				innerError: { 'request-id': requestId, date: new Date().toISOString() }
			}
		});
}

// How a tenant's settings refuse an invitation. Microsoft's pages quote the message of a refusal by the
// cross-tenant access settings, and say that the guest invite settings refuse an account that may not
// invite with Graph's usual words for a missing permission. Graph refused such an account with a 403 whose
// code is `Forbidden` (docs/test-report.md, 2026-12-26), and the run kept no message of it. The two other
// answers are inferences (docs/decisions.md, 2026-12-25).
function sendInvitationRefusal(reply: FastifyReply, block: InvitationBlock): FastifyReply {
	switch (block) {
		case 'guest invite settings':
			return sendGraphError(reply, 403, 'Forbidden', FORBIDDEN.message);
		case 'cross-tenant access settings':
			return sendGraphError(
				reply,
				403,
				FORBIDDEN.code,
				"This invitation is blocked by cross-tenant access settings. Admins in both your organization and the invited user's organization must configure cross-tenant access settings to allow the invitation."
			);
		case 'unrecognized':
			return sendGraphError(reply, 400, 'Request_BadRequest', 'The invitation was refused.');
	}
}

// A call that a test had Microsoft refuse, once: a 403, a 400 or a 404 as Graph answers a call about
// an object that it does not see yet, or a failure of Microsoft's.
function sendScriptedFault(reply: FastifyReply, status: number): FastifyReply {
	switch (status) {
		case 403:
			return sendGraphError(reply, 403, FORBIDDEN.code, FORBIDDEN.message);
		case 400:
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid object identifier.');
		case 404:
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		default:
			return sendGraphError(reply, status, 'serviceNotAvailable', 'The service is not available.');
	}
}

export function registerTenantSetupRoutes(
	app: FastifyInstance,
	microsoft: SimulatedMicrosoft
): void {
	const { directory } = microsoft;

	// The tenant admin's session behind the call, or the answer that refuses it: Graph refuses a
	// token it never issued with 401, and a call that the token's permissions do not allow with 403,
	// as a test may have it refuse a call that they allow. Only an account that administers its tenant
	// gets a token of the onboarding app, so that no call checks the account's role again.
	const authorize = async (
		request: FastifyRequest,
		reply: FastifyReply,
		allowedBy: readonly string[],
		call: SetupCall,
		// The roles of which the account must hold one for a change: none for a read.
		roles: readonly EntraRole[] | null = null
	): Promise<Session | FastifyReply> => {
		const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
		const access = token === undefined ? null : microsoft.findOnboardingAccess(token);
		if (access === null) {
			return sendGraphError(
				reply,
				401,
				'InvalidAuthenticationToken',
				'Access token validation failure.'
			);
		}
		if (!access.scopes.some((scope) => allowedBy.includes(scope))) {
			return sendGraphError(reply, 403, FORBIDDEN.code, FORBIDDEN.message);
		}
		if (roles !== null && !roles.some((role) => access.user.roles.includes(role))) {
			return sendGraphError(reply, 403, FORBIDDEN.code, FORBIDDEN.message);
		}
		await microsoft.waitIfSetupCallHeld(call);
		const fault = microsoft.takeSetupFault(call);
		return fault === null ? access : sendScriptedFault(reply, fault);
	};
	const isReply = (authorized: Session | FastifyReply): authorized is FastifyReply =>
		!('user' in authorized && 'scopes' in authorized);

	app.get('/v1.0/servicePrincipals', async (request, reply) => {
		const authorized = await authorize(request, reply, READ_APPLICATIONS, 'findApplication');
		if (isReply(authorized)) return authorized;
		const filter = readQuery(request.url).get('$filter');
		const appId = filter === null ? null : (APP_ID_FILTER.exec(filter)?.[1]?.toLowerCase() ?? null);
		if (filter !== null && appId === null) {
			return sendGraphError(reply, 400, 'Request_UnsupportedQuery', 'The filter is not supported.');
		}
		const held = directory.listApplications(authorized.user.tenantId);
		return {
			'@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#servicePrincipals',
			value: held
				.filter((application) => appId === null || application.appId === appId)
				.map(toServicePrincipal)
		};
	});

	app.post('/v1.0/servicePrincipals', async (request, reply) => {
		const authorized = await authorize(
			request,
			reply,
			WRITE_APPLICATIONS,
			'addApplication',
			CHANGE_APPLICATIONS_ROLES
		);
		if (isReply(authorized)) return authorized;
		const parsed = newApplication.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid value for the appId.');
		}
		const added = directory.addApplication(
			authorized.user.tenantId,
			parsed.data.appId,
			parsed.data.tags
		);
		if (added === 'unknown app') {
			return sendGraphError(
				reply,
				400,
				'Request_BadRequest',
				'The appId does not reference a valid application object.'
			);
		}
		if (added === 'exists') {
			return sendGraphError(
				reply,
				400,
				'Request_MultipleObjectsWithSameKeyValue',
				'A conflicting object with one or more of the specified property values is present in the directory.'
			);
		}
		return reply.code(201).header('request-id', randomUUID()).send(toServicePrincipal(added));
	});

	// An admin has the app let only the accounts assigned to it sign in: "204 No Content" (Update
	// serviceprincipal, updated 2026-05-19, read 2026-12-24).
	app.patch<{ Params: { id: string } }>('/v1.0/servicePrincipals/:id', async (request, reply) => {
		const authorized = await authorize(
			request,
			reply,
			WRITE_APPLICATIONS,
			'requireAssignment',
			CHANGE_APPLICATIONS_ROLES
		);
		if (isReply(authorized)) return authorized;
		const parsed = requirementChange.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid property.');
		}
		if (
			!directory.setAssignmentRequired(
				authorized.user.tenantId,
				request.params.id,
				parsed.data.appRoleAssignmentRequired
			)
		) {
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		}
		return reply.code(204).send();
	});

	// Deleting an enterprise application takes its grants with it, and a session's token goes on
	// working after the deletion of its own app's (runs of 2026-12-22 to 24).
	app.delete<{ Params: { id: string } }>('/v1.0/servicePrincipals/:id', async (request, reply) => {
		const authorized = await authorize(
			request,
			reply,
			WRITE_APPLICATIONS,
			'removeApplication',
			CHANGE_APPLICATIONS_ROLES
		);
		if (isReply(authorized)) return authorized;
		if (!directory.removeApplication(authorized.user.tenantId, request.params.id)) {
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		}
		return reply.code(204).send();
	});

	app.get<{ Params: { id: string } }>(
		'/v1.0/servicePrincipals/:id/oauth2PermissionGrants',
		async (request, reply) => {
			const authorized = await authorize(request, reply, READ_GRANTS, 'grant');
			if (isReply(authorized)) return authorized;
			const { tenantId } = authorized.user;
			if (directory.findApplication(tenantId, request.params.id) === null) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			const grants = directory.listGrantsOf(tenantId, request.params.id);
			const skipped = Number(readQuery(request.url).get('$skiptoken') ?? '0');
			const offset = Number.isInteger(skipped) && skipped >= 0 ? skipped : 0;
			const next = offset + GRANTS_PAGE_SIZE;
			const path = request.url.split('?')[0] ?? '';
			return {
				value: grants.slice(offset, next),
				...(next < grants.length
					? { '@odata.nextLink': `http://${request.headers.host}${path}?$skiptoken=${next}` }
					: {})
			};
		}
	);

	// The accounts of the tenant that carry an address, as their mail or as their user principal name,
	// each by its object id: none, one, or several.
	app.get('/v1.0/users', async (request, reply) => {
		const authorized = await authorize(request, reply, READ_ACCOUNTS, 'findAccount');
		if (isReply(authorized)) return authorized;
		const match = ACCOUNT_FILTER.exec(readQuery(request.url).get('$filter') ?? '');
		const [, property, quoted] = match ?? [];
		if (property !== 'mail' && property !== 'userPrincipalName') {
			return sendGraphError(reply, 400, 'Request_UnsupportedQuery', 'The filter is not supported.');
		}
		const accounts = microsoft.findAccountsByAddress(
			authorized.user.tenantId,
			(quoted ?? '').replaceAll("''", "'"),
			property
		);
		return { value: accounts.map(({ id }) => ({ id })) };
	});

	// The accounts assigned to an app, in pages like the grants.
	app.get<{ Params: { id: string } }>(
		'/v1.0/servicePrincipals/:id/appRoleAssignedTo',
		async (request, reply) => {
			const authorized = await authorize(request, reply, READ_APPLICATIONS, 'listAssignments');
			if (isReply(authorized)) return authorized;
			const { tenantId } = authorized.user;
			if (directory.findApplication(tenantId, request.params.id) === null) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			const assignments = directory.listAssignments(tenantId, request.params.id);
			const skipped = Number(readQuery(request.url).get('$skiptoken') ?? '0');
			const offset = Number.isInteger(skipped) && skipped >= 0 ? skipped : 0;
			const next = offset + ASSIGNMENTS_PAGE_SIZE;
			const path = request.url.split('?')[0] ?? '';
			return {
				value: assignments.slice(offset, next).map((assignment) => ({
					...assignment,
					principalType: 'User',
					appRoleId: DEFAULT_ACCESS_ROLE
				})),
				...(next < assignments.length
					? { '@odata.nextLink': `http://${request.headers.host}${path}?$skiptoken=${next}` }
					: {})
			};
		}
	);

	// An account is assigned to an app once, with `201 Created`; a second assignment of the account is
	// refused with a 400.
	app.post<{ Params: { id: string } }>(
		'/v1.0/servicePrincipals/:id/appRoleAssignedTo',
		async (request, reply) => {
			const authorized = await authorize(request, reply, WRITE_ASSIGNMENTS, 'assign', ASSIGN_ROLES);
			if (isReply(authorized)) return authorized;
			const { tenantId } = authorized.user;
			const parsed = newAssignment.safeParse(request.body);
			if (!parsed.success || parsed.data.resourceId !== request.params.id) {
				return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid assignment.');
			}
			// An account that was just invited is unseen for a moment, as one that does not exist.
			if (
				microsoft.findUser(tenantId, parsed.data.principalId) === null ||
				!microsoft.isSeenByAssignments(parsed.data.principalId)
			) {
				return sendGraphError(reply, 400, 'Request_BadRequest', 'Unable to find the principal.');
			}
			const added = directory.addAssignment(tenantId, request.params.id, parsed.data.principalId);
			if (added === 'unknown application') {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			if (added === 'exists') {
				return sendGraphError(
					reply,
					400,
					'Request_BadRequest',
					'Permission being assigned already exists on the object.'
				);
			}
			return reply
				.code(201)
				.header('request-id', randomUUID())
				.send({ ...added, principalType: 'User', appRoleId: DEFAULT_ACCESS_ROLE });
		}
	);

	// An assignment is removed by its id, with `204 No Content` (Delete appRoleAssignedTo, updated
	// 2025-09-04, read 2026-12-25): the roles that assign an account remove its assignment too, and an
	// assignment that the app does not hold is not found.
	app.delete<{ Params: { id: string; assignmentId: string } }>(
		'/v1.0/servicePrincipals/:id/appRoleAssignedTo/:assignmentId',
		async (request, reply) => {
			const authorized = await authorize(
				request,
				reply,
				WRITE_ASSIGNMENTS,
				'unassign',
				ASSIGN_ROLES
			);
			if (isReply(authorized)) return authorized;
			const { id, assignmentId } = request.params;
			if (!directory.removeAssignment(authorized.user.tenantId, id, assignmentId)) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			return reply.code(204).header('request-id', randomUUID()).send();
		}
	);

	// An account is deleted with `204 No Content` (Delete a user, updated 2025-07-23, read 2026-12-25), and
	// kept 30 days by Microsoft, which the simulator plays as an account that no lookup finds and that signs
	// in no more. An account of another tenant, or one deleted already, is not found.
	app.delete<{ Params: { id: string } }>('/v1.0/users/:id', async (request, reply) => {
		const authorized = await authorize(
			request,
			reply,
			DELETE_ACCOUNTS,
			'deleteAccount',
			DELETE_ACCOUNT_ROLES
		);
		if (isReply(authorized)) return authorized;
		const user = microsoft.findUser(authorized.user.tenantId, request.params.id);
		if (user === null || microsoft.isDeleted(user.id)) {
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		}
		microsoft.deleteAccount(user.id);
		return reply.code(204).header('request-id', randomUUID()).send();
	});

	// An invitation makes a guest account that is pending until its person signs in, at 201 Created
	// (Create invitation, updated 2025-07-30, read 2026-12-25), and sends the person Microsoft's email
	// only when `sendInvitationMessage` is true, which it is not by default.
	app.post('/v1.0/invitations', async (request, reply) => {
		const authorized = await authorize(request, reply, INVITE, 'invite');
		if (isReply(authorized)) return authorized;
		const { tenantId } = authorized.user;
		const parsed = newInvitation.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid invitation.');
		}
		// Where the tenant lets only the users of specific admin roles invite guests, an account that holds
		// one of them invites as it did before, and any other is refused: the cross-tenant access settings
		// refuse every invitation, whatever the roles of the account.
		const block = directory.findInvitationBlock(tenantId);
		const isInviter = INVITING_ROLES.some((role) => authorized.user.roles.includes(role));
		if (block !== null && !(block === 'guest invite settings' && isInviter)) {
			return sendInvitationRefusal(reply, block);
		}
		const { invitedUserEmailAddress: address, inviteRedirectUrl: redirectUrl } = parsed.data;
		const displayName = parsed.data.invitedUserDisplayName ?? null;
		// An address that an account of the tenant carries besides its `mail`: the simulator plays that no
		// account is made, and that the invitation is `Completed` with the account that carries it. No page
		// says what Graph answers.
		const carrier = microsoft.findUserByAlias(tenantId, address);
		const guest = carrier ?? microsoft.inviteGuest(tenantId, { address, displayName });
		if (guest === null) {
			return sendGraphError(reply, 404, 'Request_ResourceNotFound', 'The resource does not exist.');
		}
		const sendInvitationMessage = parsed.data.sendInvitationMessage ?? false;
		const id = randomUUID();
		const status = carrier === null ? 'PendingAcceptance' : 'Completed';
		directory.addInvitation(tenantId, {
			id,
			invitedUserId: guest.id,
			address,
			displayName,
			sendInvitationMessage,
			redirectUrl,
			status
		});
		const domain = microsoft.findTenant(tenantId)?.verifiedDomains?.[0] ?? 'onmicrosoft.com';
		return reply
			.code(201)
			.header('request-id', randomUUID())
			.send({
				id,
				inviteRedeemUrl: `https://login.microsoftonline.com/redeem?rd=${encodeURIComponent(id)}`,
				invitedUserDisplayName: displayName,
				invitedUserType: 'Guest',
				invitedUserEmailAddress: address,
				sendInvitationMessage,
				resetRedemption: false,
				inviteRedirectUrl: redirectUrl,
				status,
				invitedUser: {
					id: guest.id,
					userPrincipalName: `${address.replace('@', '_')}#EXT#@${domain}`
				}
			});
	});

	app.post('/v1.0/oauth2PermissionGrants', async (request, reply) => {
		const authorized = await authorize(request, reply, WRITE_GRANTS, 'grant', GRANT_ROLES);
		if (isReply(authorized)) return authorized;
		const parsed = newGrant.safeParse(request.body);
		if (!parsed.success) {
			return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid grant.');
		}
		const { clientId, consentType, principalId, resourceId, scope } = parsed.data;
		const added = directory.addGrant(authorized.user.tenantId, {
			clientId,
			consentType,
			principalId: principalId ?? null,
			resourceId,
			scope
		});
		if (typeof added === 'string') {
			return sendGraphError(
				reply,
				400,
				'Request_BadRequest',
				added === 'exists' ? 'Permission entry already exists.' : 'Unable to find the object.'
			);
		}
		return reply.code(201).header('request-id', randomUUID()).send(added);
	});

	// A grant changes its permissions: "An oAuth2PermissionGrant can be updated to change which
	// delegated permissions are granted, by adding or removing items from the list in scopes".
	app.patch<{ Params: { id: string } }>(
		'/v1.0/oauth2PermissionGrants/:id',
		async (request, reply) => {
			const authorized = await authorize(request, reply, WRITE_GRANTS, 'grant', GRANT_ROLES);
			if (isReply(authorized)) return authorized;
			const parsed = grantChange.safeParse(request.body);
			if (!parsed.success) {
				return sendGraphError(reply, 400, 'Request_BadRequest', 'Invalid grant.');
			}
			const updated = directory.updateGrantScope(
				authorized.user.tenantId,
				request.params.id,
				parsed.data.scope
			);
			if (updated === null) {
				return sendGraphError(
					reply,
					404,
					'Request_ResourceNotFound',
					'The resource does not exist.'
				);
			}
			return reply.code(204).send();
		}
	);

	// What a tenant holds of the apps that act in it, for a test to check once a session ended.
	app.get<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/applications',
		async (request) => {
			const { tenantId } = request.params;
			return {
				applications: directory.listApplications(tenantId).map((application) => ({
					...application,
					assignedAccountIds: directory
						.listAssignments(tenantId, application.id)
						.map(({ principalId }) => principalId),
					grants: directory.listGrantsOf(tenantId, application.id).map((grant) => ({
						consentType: grant.consentType,
						principalId: grant.principalId,
						resource: directory.findApplication(tenantId, grant.resourceId)?.appId ?? null,
						scope: grant.scope
					}))
				}))
			};
		}
	);

	// The accounts of a tenant, with whether a tenant admin deleted each, for a test to check what a session
	// deleted.
	app.get<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/accounts',
		async (request) => ({
			accounts: microsoft.listUsers(request.params.tenantId).map((user) => ({
				id: user.id,
				address: user.email,
				type: user.type,
				isDeleted: microsoft.isDeleted(user.id)
			}))
		})
	);

	// The invitations that the sessions made in a tenant, for a test to check what they asked of Microsoft.
	app.get<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/invitations',
		async (request) => ({ invitations: directory.listInvitations(request.params.tenantId) })
	);

	// An account of the tenant that carries one more address, which the lookups by `mail` and user
	// principal name do not find.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/aliases',
		async (request, reply) => {
			const parsed = newAlias.safeParse(request.body);
			if (!parsed.success)
				return reply.code(400).send({ error: 'Expected an account and an address' });
			const isAdded = microsoft.addAlias(parsed.data.userId, parsed.data.address);
			return reply.code(isAdded ? 204 : 404).send();
		}
	);

	// A tenant whose settings refuse every invitation, or no longer do.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/invitation-block',
		async (request, reply) => {
			const parsed = invitationBlock.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected a setting or null' });
			directory.setInvitationBlock(request.params.tenantId, parsed.data.blockedBy);
			return reply.code(204).send();
		}
	);

	// How long a guest account that was just invited stays unseen by the assignments.
	app.post('/_control/guest-visible-after', async (request, reply) => {
		const parsed = guestDelay.safeParse(request.body);
		if (!parsed.success)
			return reply.code(400).send({ error: 'Expected a number of milliseconds' });
		microsoft.setGuestVisibleAfter(parsed.data.milliseconds);
		return reply.code(204).send();
	});

	// A tenant admin who assigned an account to an app, or required assignment on it, by hand.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/assignments',
		async (request, reply) => {
			const parsed = handAssignment.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an app id and a user' });
			const { tenantId } = request.params;
			const application = directory.findApplicationByAppId(tenantId, parsed.data.appId);
			if (application === null) return reply.code(404).send({ error: 'Unknown app' });
			const added = directory.addAssignment(tenantId, application.id, parsed.data.userId);
			return reply.code(typeof added === 'string' ? 409 : 204).send();
		}
	);
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/assignment-required',
		async (request, reply) => {
			const parsed = handRequirement.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an app id and a flag' });
			const { tenantId } = request.params;
			const application = directory.findApplicationByAppId(tenantId, parsed.data.appId);
			if (application === null) return reply.code(404).send({ error: 'Unknown app' });
			directory.setAssignmentRequired(tenantId, application.id, parsed.data.isRequired);
			return reply.code(204).send();
		}
	);

	// A tenant admin gives the app permissions for every account by hand, or takes them back: the grant is
	// the one a session writes, which a tenant admin may also change in the Entra admin center.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/all-accounts-grants',
		async (request, reply) => {
			const parsed = allAccountsScopes.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an app id and scopes' });
			const isGiven = directory.grantToAllAccountsByHand(
				request.params.tenantId,
				parsed.data.appId,
				parsed.data.scopes
			);
			return isGiven ? reply.code(204).send() : reply.code(404).send({ error: 'Unknown app' });
		}
	);
	app.delete<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/all-accounts-grants',
		async (request, reply) => {
			const parsed = allAccountsScopes.safeParse(request.body);
			if (!parsed.success) return reply.code(400).send({ error: 'Expected an app id and scopes' });
			const isRevoked = directory.revokeFromAllAccountsByHand(
				request.params.tenantId,
				parsed.data.appId,
				parsed.data.scopes
			);
			return isRevoked ? reply.code(204).send() : reply.code(404).send({ error: 'No such grant' });
		}
	);

	// Accounts of the tenant consented to the app for themselves alone, each with a grant of its own,
	// as the accounts of a tenant do before its admin consents for everyone.
	app.post<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/individual-grants',
		async (request, reply) => {
			const parsed = individualGrants.safeParse(request.body);
			if (!parsed.success) {
				return reply.code(400).send({ error: 'Expected an app id and a count' });
			}
			for (let made = 0; made < parsed.data.count; made += 1) {
				const isMade = directory.consentForAccount(
					request.params.tenantId,
					parsed.data.appId,
					randomUUID(),
					['User.Read']
				);
				if (!isMade) return reply.code(404).send({ error: 'Unknown app' });
			}
			return reply.code(204).send();
		}
	);
}
