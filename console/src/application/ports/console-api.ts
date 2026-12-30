import type { Allowlist, AllowlistChange, DirectoryPage, EntryValues } from '@/domain/allowlist';
import type { Credential } from '@/domain/credentials';
import type {
	Bridge,
	BridgeValues,
	Organization,
	OrganizationOverview
} from '@/domain/organization';
import type { Person } from '@/domain/person';
import type {
	ConnectionRole,
	GivenConnection,
	StayingInTenant,
	TenantChangeProgress,
	TenantsOverview,
	TenantValueName,
	TenantValueProblem
} from '@/domain/tenants';
import type { TracePage, TraceQuery } from '@/domain/trace';

// A call to the platform that did not give its answer: its HTTP status, or null when the platform
// could not be reached.
export class ConsoleApiError extends Error {
	readonly status: number | null;

	constructor(status: number | null, options?: ErrorOptions) {
		super(
			status === null ? 'The platform did not answer' : `The platform answered ${String(status)}`,
			options
		);
		this.name = 'ConsoleApiError';
		this.status = status;
	}

	// The platform does not take the person's access token: their session ended, or it was never
	// one the platform accepts.
	isRefusal(): boolean {
		return this.status === 401;
	}

	// The platform answers that the system it reads the list of organizations from, the chat control
	// plane, does not answer.
	isControlPlaneUnavailable(): boolean {
		return this.status === 502;
	}

	// The platform takes the person's access token, and the person may not do what they asked: they
	// do not administer the organization they named.
	isForbidden(): boolean {
		return this.status === 403;
	}

	// The platform knows nothing of what the person named.
	isNotFound(): boolean {
		return this.status === 404;
	}

	// The platform needs a system it does not reach, as the directory a search reads.
	isUnavailable(): boolean {
		return this.status === 503;
	}
}

// What is wrong with a value of a creation, where the platform says it is.
export interface BridgeIssue {
	readonly path: string;
	readonly message: string;
}

// How the platform ended a creation of a bridge it was asked for: made, refused, or stopped at a
// step. A creation that stops at the homeserver's check or at the control plane made no bridge.
export type BridgeCreation =
	| { readonly kind: 'created'; readonly bridge: Bridge }
	| { readonly kind: 'exists'; readonly bridge: Bridge }
	| { readonly kind: 'invalid'; readonly issues: readonly BridgeIssue[] }
	| { readonly kind: 'not found' }
	| {
			readonly kind: 'failed';
			readonly step: string;
			readonly reason: string;
			readonly bridge: Bridge | null;
	  };

// Why the platform gave no connection URL: the bridge's state takes none now, or has its home tenant
// already, or the organization has no bridge, or the request was not one. The platform's own codes,
// which the console words in each language.
export type ConnectionAskRefusal =
	'invalid' | 'not found' | 'agreement required' | 'not running' | 'home tenant exists';

export type ConnectionAsk =
	| { readonly kind: 'asked'; readonly connection: GivenConnection }
	| { readonly kind: 'refused'; readonly reason: ConnectionAskRefusal };

// Why a connection URL was not revoked: it is none of the bridge's, or it can no longer be, since a
// tenant connected through it, or it expired, or it was revoked already.
export type ConnectionRevocationRefusal = 'not found' | 'used' | 'expired' | 'revoked';

export type ConnectionRevocation =
	| { readonly kind: 'revoked' }
	| { readonly kind: 'refused'; readonly reason: ConnectionRevocationRefusal };

// What is wrong with a value of a correction, where the platform says it is.
export interface TenantIssue {
	readonly field: TenantValueName;
	readonly problem: TenantValueProblem;
}

// How the platform ended a change of a tenant it was asked for: saved, with what the bridge does next,
// or refused, or stopped before it saved anything.
export type TenantChange =
	| {
			readonly kind: 'saved';
			readonly progress: TenantChangeProgress;
			// What a disconnection leaves in the tenant: nothing is told of a correction.
			readonly staysInTenant: readonly StayingInTenant[];
	  }
	| { readonly kind: 'invalid'; readonly issues: readonly TenantIssue[] }
	// The organization has no bridge or the bridge no such tenant, or the bridge is being made or deleted.
	| { readonly kind: 'refused'; readonly reason: 'not found' | 'not running' }
	| { readonly kind: 'failed'; readonly step: string };

// The platform's console API (src/platform/console/), which the person's access token opens. Each
// call fails with a ConsoleApiError, except a creation or a change of the tenants that the platform
// answered in one of its own words.
export interface ConsoleApi {
	fetchPerson(): Promise<Person>;
	// An organization's bridge, tenants and admins (organization-overview-routes.ts): 403 for an
	// organization the person does not administer, which a platform admin does.
	fetchOrganizationOverview(organizationId: string): Promise<OrganizationOverview>;
	// Ends the person's access token at the platform, whatever the SSO does of the session next.
	endSession(): Promise<void>;
	// The organizations the chat control plane deploys, each with its bridge, as a platform admin
	// sees them.
	listOrganizations(): Promise<readonly Organization[]>;
	createBridge(organizationId: string, values: BridgeValues): Promise<BridgeCreation>;
	// A page of the trace of the platform's changes, newest first, as a platform admin reads it.
	fetchTrace(query: TraceQuery): Promise<TracePage>;
	// The certificates of LINAGORA's Microsoft apps, for a platform admin alone.
	fetchCredentials(): Promise<readonly Credential[]>;
	// The organization's allowlist, with the state of each person's link in each tenant of their
	// entry and whom the directory no longer lists (organization-allowlist-routes.ts).
	fetchAllowlist(organizationId: string): Promise<Allowlist>;
	// A page of the organization's people whom a search of at least two characters matches. A
	// directory that does not answer is a 503 (`isUnavailable`), and an organization without a
	// bridge a 404.
	searchDirectory(organizationId: string, text: string, page: number): Promise<DirectoryPage>;
	// Adds the person of the Matrix account to the allowlist, or changes their entry: what the
	// values leave out is the entry's own, or the person's address and every tenant for a new one.
	// Answered once the bridge runs with the change, as the platform words how it ended.
	saveAllowlistEntry(
		organizationId: string,
		matrixUserId: string,
		values: Partial<EntryValues>
	): Promise<AllowlistChange>;
	removeAllowlistEntry(organizationId: string, matrixUserId: string): Promise<AllowlistChange>;
	// The organization's bridge's state, tenants and connection URLs not used yet
	// (organization-tenants-routes.ts).
	fetchOrganizationTenants(organizationId: string): Promise<TenantsOverview>;
	// A connection URL for a tenant to connect in its role, which the answer holds once.
	askConnection(organizationId: string, role: ConnectionRole): Promise<ConnectionAsk>;
	revokeConnection(organizationId: string, connectionId: string): Promise<ConnectionRevocation>;
	// Changes the name and the email domains of one of the organization's tenants.
	correctTenant(
		organizationId: string,
		tenantId: string,
		values: { readonly name: string; readonly emailDomains: readonly string[] }
	): Promise<TenantChange>;
	// Takes one of the organization's tenants out of its bridge, which ends the links made in it.
	disconnectTenant(organizationId: string, tenantId: string): Promise<TenantChange>;
}
