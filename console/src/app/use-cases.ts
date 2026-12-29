import type { Analytics } from '@/application/analytics/ports';
import type { AuthSession } from '@/application/ports/auth-session';
import type { ConsoleApi } from '@/application/ports/console-api';
import { askConnection } from '@/application/use-cases/ask-connection';
import { correctTenant } from '@/application/use-cases/correct-tenant';
import { createBridge } from '@/application/use-cases/create-bridge';
import { disconnectTenant } from '@/application/use-cases/disconnect-tenant';
import { fetchAllowlist } from '@/application/use-cases/fetch-allowlist';
import { fetchCredentials } from '@/application/use-cases/fetch-credentials';
import { fetchOrganizationOverview } from '@/application/use-cases/fetch-organization-overview';
import { fetchOrganizationTenants } from '@/application/use-cases/fetch-organization-tenants';
import { fetchPerson } from '@/application/use-cases/fetch-person';
import { fetchTrace } from '@/application/use-cases/fetch-trace';
import { listOrganizations } from '@/application/use-cases/list-organizations';
import { removeAllowlistEntry } from '@/application/use-cases/remove-allowlist-entry';
import { restoreSession } from '@/application/use-cases/restore-session';
import { retrySignIn } from '@/application/use-cases/retry-sign-in';
import { revokeConnection } from '@/application/use-cases/revoke-connection';
import { saveAllowlistEntry } from '@/application/use-cases/save-allowlist-entry';
import { searchDirectory } from '@/application/use-cases/search-directory';
import { signOut } from '@/application/use-cases/sign-out';
import type { UseCases } from '@/application/use-cases/use-cases';
import { watchSessionEnd } from '@/application/use-cases/watch-session-end';

export interface UseCasesDeps {
	readonly session: AuthSession;
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

// Binds each use case to the adapters the console runs on.
export function makeUseCases({ session, api, analytics }: UseCasesDeps): UseCases {
	return {
		restoreSession: () => restoreSession(session),
		fetchPerson: () => fetchPerson(api),
		fetchOrganizationOverview: (organizationId) => fetchOrganizationOverview(api, organizationId),
		signOut: (input) => signOut({ api, session, analytics }, input),
		retrySignIn: (input) => retrySignIn({ session, analytics }, input),
		watchSessionEnd: (callback) => watchSessionEnd(session, callback),
		listOrganizations: () => listOrganizations(api),
		createBridge: (input) => createBridge({ api, analytics }, input),
		fetchTrace: (query) => fetchTrace(api, query),
		fetchCredentials: () => fetchCredentials(api),
		fetchAllowlist: (organizationId) => fetchAllowlist(api, organizationId),
		searchDirectory: (input) => searchDirectory({ api, analytics }, input),
		saveAllowlistEntry: (input) => saveAllowlistEntry({ api, analytics }, input),
		removeAllowlistEntry: (input) => removeAllowlistEntry({ api, analytics }, input),
		fetchOrganizationTenants: (organizationId) => fetchOrganizationTenants(api, organizationId),
		askConnection: (input) => askConnection({ api, analytics }, input),
		revokeConnection: (input) => revokeConnection({ api, analytics }, input),
		correctTenant: (input) => correctTenant({ api, analytics }, input),
		disconnectTenant: (input) => disconnectTenant({ api, analytics }, input)
	};
}
