import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConsoleApi, TenantChange } from '@/application/ports/console-api';
import { computeTenantChangeFailureCode } from '@/application/use-cases/tenant-change-failure';
import type { ConnectionRole } from '@/domain/tenants';

export interface DisconnectTenantDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface DisconnectTenantInput {
	readonly organizationId: string;
	readonly tenantId: string;
	// What the tenant is in the bridge, which the report tells: never which tenant it is.
	readonly role: ConnectionRole;
	readonly input: InputKind;
}

// Takes a tenant out of the organization's bridge, which ends the links made in it, and reports how
// it ended. A platform that does not answer fails the call, as any other.
export async function disconnectTenant(
	{ api, analytics }: DisconnectTenantDeps,
	{ organizationId, tenantId, role, input }: DisconnectTenantInput
): Promise<TenantChange> {
	analytics.track({ name: 'tenant_disconnection_submitted', role, input });
	let change: TenantChange;
	try {
		change = await api.disconnectTenant(organizationId, tenantId);
	} catch (error: unknown) {
		analytics.track({ name: 'tenant_disconnection_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		change.kind === 'saved'
			? { name: 'tenant_disconnection_succeeded', role }
			: { name: 'tenant_disconnection_failed', code: computeTenantChangeFailureCode(change) }
	);
	return change;
}
