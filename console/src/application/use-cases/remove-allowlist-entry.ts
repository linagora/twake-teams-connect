import type { InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConsoleApi } from '@/application/ports/console-api';
import { computeEntryFailureCode } from '@/application/use-cases/entry-failure-code';
import { isChangeDone, type AllowlistChange } from '@/domain/allowlist';

export interface RemoveAllowlistEntryDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface RemoveAllowlistEntryInput {
	readonly organizationId: string;
	readonly matrixUserId: string;
	readonly input: InputKind;
}

// Takes a person off the allowlist, which ends their links, and reports how it ended. The platform
// answers once the bridge runs without them. A platform that does not answer fails the call.
export async function removeAllowlistEntry(
	{ api, analytics }: RemoveAllowlistEntryDeps,
	{ organizationId, matrixUserId, input }: RemoveAllowlistEntryInput
): Promise<AllowlistChange> {
	analytics.track({ name: 'allowlist_entry_removal_submitted', input });
	let change: AllowlistChange;
	try {
		change = await api.removeAllowlistEntry(organizationId, matrixUserId);
	} catch (error: unknown) {
		analytics.track({ name: 'allowlist_entry_removal_failed', code: 'platform' });
		throw error;
	}
	analytics.track(
		isChangeDone(change)
			? { name: 'allowlist_entry_removal_succeeded', hasChanged: change.kind === 'applied' }
			: { name: 'allowlist_entry_removal_failed', code: computeEntryFailureCode(change) }
	);
	return change;
}
