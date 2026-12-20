import type { TenantChangeFailureCode } from '@/application/analytics/events';
import type { TenantChange } from '@/application/ports/console-api';

// Why a change of a tenant that the platform answered did not make it, for the report of the action:
// it stopped at a step of its own, or refused what was asked.
export function computeTenantChangeFailureCode(
	change: Exclude<TenantChange, { kind: 'saved' }>
): TenantChangeFailureCode {
	return change.kind === 'failed' ? 'step' : 'refused';
}
