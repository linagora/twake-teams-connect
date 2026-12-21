import type { Allowlist, AllowlistChange, DirectoryPage, EntryValues } from '@/domain/allowlist';
import type {
	Bridge,
	BridgeValues,
	Organization,
	OrganizationOverview
} from '@/domain/organization';
import type { Person } from '@/domain/person';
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

// The platform's console API (src/platform/console/), which the person's access token opens. Each
// call fails with a ConsoleApiError, except a creation that the platform answered in one of its
// own words.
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
}
