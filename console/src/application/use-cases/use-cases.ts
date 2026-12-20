import type { InputKind } from '@/application/analytics/events';
import type { SessionRestoration } from '@/application/ports/auth-session';
import type { BridgeCreation } from '@/application/ports/console-api';
import type { CreateBridgeInput } from '@/application/use-cases/create-bridge';
import type { RemoveAllowlistEntryInput } from '@/application/use-cases/remove-allowlist-entry';
import type { SaveAllowlistEntryInput } from '@/application/use-cases/save-allowlist-entry';
import type { SearchDirectoryInput } from '@/application/use-cases/search-directory';
import type { Allowlist, AllowlistChange, DirectoryPage } from '@/domain/allowlist';
import type { Organization, OrganizationOverview } from '@/domain/organization';
import type { Person } from '@/domain/person';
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
	fetchAllowlist(organizationId: string): Promise<Allowlist>;
	searchDirectory(input: SearchDirectoryInput): Promise<DirectoryPage>;
	saveAllowlistEntry(input: SaveAllowlistEntryInput): Promise<AllowlistChange>;
	removeAllowlistEntry(input: RemoveAllowlistEntryInput): Promise<AllowlistChange>;
}
