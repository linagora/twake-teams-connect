import { randomUUID } from 'node:crypto';

import type { InvitationSetting } from '../graph/protocol.js';

// Microsoft Graph's own app, whose enterprise application every tenant holds: a grant of Graph's
// delegated permissions names it as its resource (Create oAuth2PermissionGrant, updated 2025-07-23,
// read 2026-12-24).
export const GRAPH_APP_ID = '00000003-0000-0000-c000-000000000000';

// An app in a tenant, its enterprise application, which Graph calls a service principal: the object
// a tenant's consents and assignments attach to, apart from the app's registration in its own tenant.
export interface SimulatedEnterpriseApplication {
	readonly id: string;
	// The app's client id.
	readonly appId: string;
	readonly displayName: string;
	// Whether only the accounts assigned to it may sign in to it: "Specifies whether an
	// appRoleAssignment to a user or group is required before Microsoft Entra ID will issue a user or
	// access token to the application" (Update serviceprincipal, updated 2026-05-19, read 2026-12-24).
	readonly assignmentRequired: boolean;
	// "Custom strings that can be used to categorize and identify the service principal" (servicePrincipal
	// resource type, updated 2026-11-17, read 2026-12-26), one of which has the Entra admin center list it.
	readonly tags: readonly string[];
}

// An account assigned to an app with its default access, as Graph's appRoleAssignment tells it.
export interface SimulatedAssignment {
	readonly id: string;
	// The assigned account's object id.
	readonly principalId: string;
	// The app's enterprise application, by its object id.
	readonly resourceId: string;
}

// A delegated permission grant: the scopes of a resource that a client application may use, for every
// account of the tenant (`AllPrincipals`) or for one account (`Principal`).
export interface SimulatedGrant {
	readonly id: string;
	// The client application's enterprise application, by its object id.
	readonly clientId: string;
	readonly consentType: 'AllPrincipals' | 'Principal';
	readonly principalId: string | null;
	// The resource's enterprise application, by its object id.
	readonly resourceId: string;
	// The permissions, separated by spaces.
	readonly scope: string;
}

// An invitation of a guest account that a session made, as the tenant admin's tenant kept it.
export interface SimulatedInvitation {
	readonly id: string;
	// The guest account's object id.
	readonly invitedUserId: string;
	readonly address: string;
	readonly displayName: string | null;
	// Whether Microsoft sent the person its invitation email.
	readonly sendInvitationMessage: boolean;
	readonly redirectUrl: string;
	// What the invitation answered: `PendingAcceptance` for a guest account that it made, `Completed` for an
	// address that an account of the tenant already carries (the invitation resource's `status`, updated
	// 2025-12-03, read 2026-12-25: no page says what Graph answers for such an address).
	readonly status: 'PendingAcceptance' | 'Completed';
}

// What makes a tenant refuse every invitation: one of the settings that Microsoft's pages name, or a
// refusal that no word of its message attributes.
export type InvitationBlock = InvitationSetting | 'unrecognized';

export type GrantRefusal = 'unknown client' | 'unknown resource' | 'exists';
export type ApplicationRefusal = 'unknown app' | 'exists';
export type AssignmentRefusal = 'unknown application' | 'exists';

// What each tenant holds of the apps that act in it, as Graph tells it to a tenant admin: the
// enterprise applications and the delegated permission grants. An app of a registration the
// simulator knows is added to a tenant by an admin, or by a consent, and a tenant admin deletes its
// enterprise application, which takes its grants with it: after the deletion of an app's enterprise
// application, the next sign-in to the app asked for consent again (run of 2026-12-23,
// docs/research/2026-12-23-tenant-setup-run.md, section 8.1, Q4).
export class SimulatedDirectory {
	// The apps whose registrations the simulator knows, by client id, with their display names.
	readonly #registrations = new Map<string, string>();
	readonly #applications = new Map<string, SimulatedEnterpriseApplication[]>();
	readonly #grants = new Map<string, SimulatedGrant[]>();
	readonly #assignments = new Map<string, SimulatedAssignment[]>();
	readonly #invitations = new Map<string, SimulatedInvitation[]>();
	readonly #invitationBlocks = new Map<string, InvitationBlock>();

	registerApp(appId: string, displayName: string): void {
		this.#registrations.set(appId, displayName);
	}

	// The enterprise applications the tenant holds. Graph's is among them from the start.
	listApplications(tenantId: string): readonly SimulatedEnterpriseApplication[] {
		this.#ensureGraph(tenantId);
		return this.#applications.get(tenantId) ?? [];
	}

	findApplicationByAppId(tenantId: string, appId: string): SimulatedEnterpriseApplication | null {
		return this.listApplications(tenantId).find((candidate) => candidate.appId === appId) ?? null;
	}

	findApplication(tenantId: string, id: string): SimulatedEnterpriseApplication | null {
		return this.listApplications(tenantId).find((candidate) => candidate.id === id) ?? null;
	}

	// Adds the app to the tenant: "For multitenant apps", an Application Administrator or a Cloud
	// Application Administrator creates its service principal (Create servicePrincipal, updated
	// 2026-03-14, read 2026-12-24). An app the simulator does not know has none to add, and the tenant
	// holds one of an app once: Graph answers a second with a conflict. The tags are those of the call: no
	// page of Microsoft's says which ones an app has that a consent added.
	addApplication(
		tenantId: string,
		appId: string,
		tags: readonly string[] = []
	): SimulatedEnterpriseApplication | ApplicationRefusal {
		const displayName = this.#registrations.get(appId);
		if (displayName === undefined) return 'unknown app';
		if (this.findApplicationByAppId(tenantId, appId) !== null) return 'exists';
		const added = { id: randomUUID(), appId, displayName, assignmentRequired: false, tags };
		this.#applications.set(tenantId, [...this.listApplications(tenantId), added]);
		return added;
	}

	// An admin has the app let only the accounts assigned to it sign in, or not: false for an
	// enterprise application the tenant does not hold.
	setAssignmentRequired(tenantId: string, id: string, isRequired: boolean): boolean {
		const held = this.listApplications(tenantId);
		if (!held.some((candidate) => candidate.id === id)) return false;
		this.#applications.set(
			tenantId,
			held.map((candidate) =>
				candidate.id === id ? { ...candidate, assignmentRequired: isRequired } : candidate
			)
		);
		return true;
	}

	listInvitations(tenantId: string): readonly SimulatedInvitation[] {
		return this.#invitations.get(tenantId) ?? [];
	}

	addInvitation(tenantId: string, invitation: SimulatedInvitation): void {
		this.#invitations.set(tenantId, [...this.listInvitations(tenantId), invitation]);
	}

	// The tenant's settings now refuse every invitation, or none does.
	setInvitationBlock(tenantId: string, block: InvitationBlock | null): void {
		if (block === null) this.#invitationBlocks.delete(tenantId);
		else this.#invitationBlocks.set(tenantId, block);
	}

	findInvitationBlock(tenantId: string): InvitationBlock | null {
		return this.#invitationBlocks.get(tenantId) ?? null;
	}

	listAssignments(tenantId: string, applicationId: string): readonly SimulatedAssignment[] {
		return (this.#assignments.get(tenantId) ?? []).filter(
			(assignment) => assignment.resourceId === applicationId
		);
	}

	// An account is assigned to an app once: Graph refuses a second assignment of the same account,
	// with a 400, which is why an assignment that exists is read before one is made.
	addAssignment(
		tenantId: string,
		applicationId: string,
		principalId: string
	): SimulatedAssignment | AssignmentRefusal {
		if (this.findApplication(tenantId, applicationId) === null) return 'unknown application';
		const exists = this.listAssignments(tenantId, applicationId).some(
			(assignment) => assignment.principalId === principalId
		);
		if (exists) return 'exists';
		const added = { id: randomUUID(), principalId, resourceId: applicationId };
		this.#assignments.set(tenantId, [...(this.#assignments.get(tenantId) ?? []), added]);
		return added;
	}

	// An assignment is removed by its id, once: one that the app does not hold is not found.
	removeAssignment(tenantId: string, applicationId: string, assignmentId: string): boolean {
		const held = this.#assignments.get(tenantId) ?? [];
		if (
			!held.some(
				(assignment) => assignment.id === assignmentId && assignment.resourceId === applicationId
			)
		) {
			return false;
		}
		this.#assignments.set(
			tenantId,
			held.filter((assignment) => assignment.id !== assignmentId)
		);
		return true;
	}

	// Whether the app lets this account sign in: any account where the app requires no assignment,
	// else the accounts assigned to it. An app the tenant does not hold asks nothing.
	isSignInAllowed(tenantId: string, appId: string, principalId: string): boolean {
		const application = this.findApplicationByAppId(tenantId, appId);
		if (application === null || !application.assignmentRequired) return true;
		return this.listAssignments(tenantId, application.id).some(
			(assignment) => assignment.principalId === principalId
		);
	}

	removeApplication(tenantId: string, id: string): boolean {
		const held = this.listApplications(tenantId);
		if (!held.some((candidate) => candidate.id === id)) return false;
		this.#applications.set(
			tenantId,
			held.filter((candidate) => candidate.id !== id)
		);
		this.#grants.set(
			tenantId,
			(this.#grants.get(tenantId) ?? []).filter((grant) => grant.clientId !== id)
		);
		this.#assignments.set(
			tenantId,
			(this.#assignments.get(tenantId) ?? []).filter((assignment) => assignment.resourceId !== id)
		);
		return true;
	}

	listGrants(tenantId: string): readonly SimulatedGrant[] {
		return this.#grants.get(tenantId) ?? [];
	}

	listGrantsOf(tenantId: string, clientId: string): readonly SimulatedGrant[] {
		return this.listGrants(tenantId).filter((grant) => grant.clientId === clientId);
	}

	// A grant of a client to a resource is made once for a consent type and a principal: a second one
	// is refused, which is why a grant that exists is widened, not made again.
	addGrant(tenantId: string, grant: Omit<SimulatedGrant, 'id'>): SimulatedGrant | GrantRefusal {
		if (this.findApplication(tenantId, grant.clientId) === null) return 'unknown client';
		if (this.findApplication(tenantId, grant.resourceId) === null) return 'unknown resource';
		const exists = this.listGrantsOf(tenantId, grant.clientId).some(
			(held) =>
				held.resourceId === grant.resourceId &&
				held.consentType === grant.consentType &&
				held.principalId === grant.principalId
		);
		if (exists) return 'exists';
		const added = { id: randomUUID(), ...grant };
		this.#grants.set(tenantId, [...this.listGrants(tenantId), added]);
		return added;
	}

	updateGrantScope(tenantId: string, id: string, scope: string): SimulatedGrant | null {
		const held = this.listGrants(tenantId);
		const found = held.find((grant) => grant.id === id);
		if (found === undefined) return null;
		const updated = { ...found, scope };
		this.#grants.set(
			tenantId,
			held.map((grant) => (grant.id === id ? updated : grant))
		);
		return updated;
	}

	// An account consents to an app for itself alone: the app's enterprise application joins the
	// tenant if it was not there, and a grant for the account names the Graph permissions, those it
	// already held and these. False for an app the simulator does not know.
	consentForAccount(
		tenantId: string,
		appId: string,
		principalId: string,
		scopes: readonly string[]
	): boolean {
		const application =
			this.findApplicationByAppId(tenantId, appId) ?? this.addApplication(tenantId, appId);
		const graph = this.findApplicationByAppId(tenantId, GRAPH_APP_ID);
		if (typeof application === 'string' || graph === null) return false;
		const held = this.listGrantsOf(tenantId, application.id).find(
			(grant) =>
				grant.consentType === 'Principal' &&
				grant.principalId === principalId &&
				grant.resourceId === graph.id
		);
		const named = [...new Set([...(held?.scope.split(' ') ?? []), ...scopes])].join(' ');
		if (held !== undefined) return this.updateGrantScope(tenantId, held.id, named) !== null;
		const added = this.addGrant(tenantId, {
			clientId: application.id,
			consentType: 'Principal',
			principalId,
			resourceId: graph.id,
			scope: named
		});
		return typeof added !== 'string';
	}

	// The permissions of Graph that the grant of the app for every account of the tenant holds: none where the
	// tenant holds no such grant. The scopes that the bridge's refresh asks for apart, the files' and the
	// photos', are consented to by what a session wrote here.
	listAllAccountsGrantScopes(tenantId: string, appId: string): readonly string[] {
		const application = this.findApplicationByAppId(tenantId, appId);
		const graph = this.findApplicationByAppId(tenantId, GRAPH_APP_ID);
		if (application === null || graph === null) return [];
		return [
			...new Set(
				this.listGrantsOf(tenantId, application.id)
					.filter((grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.id)
					.flatMap((grant) => grant.scope.split(' '))
					.filter((scope) => scope !== '')
			)
		];
	}

	// A tenant admin gives the app permissions of Graph for every account by hand, in the Entra admin center: the
	// grant that the app holds for every account of the tenant, made if there is none, holds them besides what
	// it held. False for an app the simulator does not know.
	grantToAllAccountsByHand(tenantId: string, appId: string, scopes: readonly string[]): boolean {
		const application =
			this.findApplicationByAppId(tenantId, appId) ?? this.addApplication(tenantId, appId);
		const graph = this.findApplicationByAppId(tenantId, GRAPH_APP_ID);
		if (typeof application === 'string' || graph === null) return false;
		const held = this.listGrantsOf(tenantId, application.id).find(
			(grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.id
		);
		const named = [...new Set([...(held?.scope.split(' ') ?? []), ...scopes])]
			.filter((scope) => scope !== '')
			.join(' ');
		if (held !== undefined) return this.updateGrantScope(tenantId, held.id, named) !== null;
		const added = this.addGrant(tenantId, {
			clientId: application.id,
			consentType: 'AllPrincipals',
			principalId: null,
			resourceId: graph.id,
			scope: named
		});
		return typeof added !== 'string';
	}

	// A tenant admin takes permissions back from the grant that the app holds for every account, by hand:
	// "Revoke permission", as the guide says. False where the app holds no such grant.
	revokeFromAllAccountsByHand(tenantId: string, appId: string, scopes: readonly string[]): boolean {
		const application = this.findApplicationByAppId(tenantId, appId);
		const graph = this.findApplicationByAppId(tenantId, GRAPH_APP_ID);
		if (application === null || graph === null) return false;
		const held = this.listGrantsOf(tenantId, application.id).find(
			(grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.id
		);
		if (held === undefined) return false;
		const kept = held.scope.split(' ').filter((scope) => scope !== '' && !scopes.includes(scope));
		return this.updateGrantScope(tenantId, held.id, kept.join(' ')) !== null;
	}

	hasAllAccountsGrant(tenantId: string, appId: string, scopes: readonly string[]): boolean {
		const granted = new Set(this.listAllAccountsGrantScopes(tenantId, appId));
		return scopes.length > 0 && scopes.every((scope) => granted.has(scope));
	}

	#ensureGraph(tenantId: string): void {
		const held = this.#applications.get(tenantId) ?? [];
		if (held.some((candidate) => candidate.appId === GRAPH_APP_ID)) return;
		this.#applications.set(tenantId, [
			...held,
			{
				id: randomUUID(),
				appId: GRAPH_APP_ID,
				displayName: 'Microsoft Graph',
				assignmentRequired: false,
				tags: []
			}
		]);
	}
}
