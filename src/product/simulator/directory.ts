import { randomUUID } from 'node:crypto';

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

export type GrantRefusal = 'unknown client' | 'unknown resource' | 'exists';
export type ApplicationRefusal = 'unknown app' | 'exists';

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
	// holds one of an app once: Graph answers a second with a conflict.
	addApplication(
		tenantId: string,
		appId: string
	): SimulatedEnterpriseApplication | ApplicationRefusal {
		const displayName = this.#registrations.get(appId);
		if (displayName === undefined) return 'unknown app';
		if (this.findApplicationByAppId(tenantId, appId) !== null) return 'exists';
		const added = { id: randomUUID(), appId, displayName };
		this.#applications.set(tenantId, [...this.listApplications(tenantId), added]);
		return added;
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

	hasAllAccountsGrant(tenantId: string, appId: string, scopes: readonly string[]): boolean {
		const application = this.findApplicationByAppId(tenantId, appId);
		const graph = this.findApplicationByAppId(tenantId, GRAPH_APP_ID);
		if (application === null || graph === null) return false;
		const granted = new Set(
			this.listGrantsOf(tenantId, application.id)
				.filter((grant) => grant.consentType === 'AllPrincipals' && grant.resourceId === graph.id)
				.flatMap((grant) => grant.scope.split(' '))
		);
		return scopes.every((scope) => granted.has(scope));
	}

	#ensureGraph(tenantId: string): void {
		const held = this.#applications.get(tenantId) ?? [];
		if (held.some((candidate) => candidate.appId === GRAPH_APP_ID)) return;
		this.#applications.set(tenantId, [
			...held,
			{ id: randomUUID(), appId: GRAPH_APP_ID, displayName: 'Microsoft Graph' }
		]);
	}
}
