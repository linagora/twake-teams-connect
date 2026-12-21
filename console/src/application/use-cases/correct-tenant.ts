import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConsoleApi, TenantChange } from '@/application/ports/console-api';
import { computeTenantChangeFailureCode } from '@/application/use-cases/tenant-change-failure';
import { trimTenantValues, type TenantValues } from '@/domain/tenants';

export interface CorrectTenantDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface CorrectTenantInput {
	readonly organizationId: string;
	readonly tenantId: string;
	readonly values: TenantValues;
	readonly input: InputKind;
}

// Corrects the name and the email domains of a tenant by hand, as the person typed them, and reports
// how it ended. A platform that does not answer fails the call, as any other.
export async function correctTenant(
	{ api, analytics }: CorrectTenantDeps,
	{ organizationId, tenantId, values, input }: CorrectTenantInput
): Promise<TenantChange> {
	analytics.track({ name: 'tenant_correction_submitted', input });
	let change: TenantChange;
	try {
		change = await api.correctTenant(organizationId, tenantId, trimTenantValues(values));
	} catch (error: unknown) {
		analytics.track({ name: 'tenant_correction_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		change.kind === 'saved'
			? { name: 'tenant_correction_succeeded' }
			: { name: 'tenant_correction_failed', code: computeTenantChangeFailureCode(change) }
	);
	return change;
}
