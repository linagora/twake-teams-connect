import type { InputKind } from '@/application/analytics/events';
import type { SessionRestoration } from '@/application/ports/auth-session';
import type {
	BridgeCreation,
	ConnectionAsk,
	ConnectionRevocation,
	TenantChange
} from '@/application/ports/console-api';
import type { AskConnectionInput } from '@/application/use-cases/ask-connection';
import type { CorrectTenantInput } from '@/application/use-cases/correct-tenant';
import type { CreateBridgeInput } from '@/application/use-cases/create-bridge';
import type { DisconnectTenantInput } from '@/application/use-cases/disconnect-tenant';
import type { RemoveAllowlistEntryInput } from '@/application/use-cases/remove-allowlist-entry';
import type { RevokeConnectionInput } from '@/application/use-cases/revoke-connection';
import type { SaveAllowlistEntryInput } from '@/application/use-cases/save-allowlist-entry';
import type { SearchDirectoryInput } from '@/application/use-cases/search-directory';
import type { Allowlist, AllowlistChange, DirectoryPage } from '@/domain/allowlist';
import type { Credential } from '@/domain/credentials';
import type { Organization, OrganizationOverview } from '@/domain/organization';
import type { Person } from '@/domain/person';
import type { TenantsOverview } from '@/domain/tenants';
import type { TracePage, TraceQuery } from '@/domain/trace';

// What the screens ask of the console, once the composition root has bound each use case to its
// adapters.
export interface UseCases {
	restoreSession(): Promise<SessionRestoration>;
	fetchPerson(): Promise<Person>;
	fetchOrganizationOverview(organizationId: string): Promise<OrganizationOverview>;
	signOut(input: InputKind): Promise<void>;
	retrySignIn(input: InputKind): Promise<SessionRestoration>;
	// Calls back when the session ends in another tab; the result stops it.
	watchSessionEnd(callback: () => void): () => void;
	listOrganizations(): Promise<readonly Organization[]>;
	createBridge(input: CreateBridgeInput): Promise<BridgeCreation>;
	fetchTrace(query: TraceQuery): Promise<TracePage>;
	fetchCredentials(): Promise<readonly Credential[]>;
	fetchAllowlist(organizationId: string): Promise<Allowlist>;
	searchDirectory(input: SearchDirectoryInput): Promise<DirectoryPage>;
	saveAllowlistEntry(input: SaveAllowlistEntryInput): Promise<AllowlistChange>;
	removeAllowlistEntry(input: RemoveAllowlistEntryInput): Promise<AllowlistChange>;
	fetchOrganizationTenants(organizationId: string): Promise<TenantsOverview>;
	askConnection(input: AskConnectionInput): Promise<ConnectionAsk>;
	revokeConnection(input: RevokeConnectionInput): Promise<ConnectionRevocation>;
	correctTenant(input: CorrectTenantInput): Promise<TenantChange>;
	disconnectTenant(input: DisconnectTenantInput): Promise<TenantChange>;
}
