import type { EntryMode, InputKind } from '@/application/analytics/events';
import type { Analytics } from '@/application/analytics/ports';
import type { ConsoleApi } from '@/application/ports/console-api';
import { computeEntryFailureCode } from '@/application/use-cases/entry-failure-code';
import { isChangeDone, type AllowlistChange, type EntryValues } from '@/domain/allowlist';

export interface SaveAllowlistEntryDeps {
	readonly api: ConsoleApi;
	readonly analytics: Analytics;
}

export interface SaveAllowlistEntryInput {
	readonly organizationId: string;
	readonly matrixUserId: string;
	readonly mode: EntryMode;
	// What the entry is set to. A new entry that leaves them out takes the person's address and every
	// tenant.
	readonly values: Partial<EntryValues>;
	readonly input: InputKind;
}

// Adds a person to the allowlist, or changes their entry, and reports how it ended. The platform
// answers once the bridge runs with it, which takes a few seconds: it starts again to read it. A
// platform that does not answer fails the call, as any other.
export async function saveAllowlistEntry(
	{ api, analytics }: SaveAllowlistEntryDeps,
	{ organizationId, matrixUserId, mode, values, input }: SaveAllowlistEntryInput
): Promise<AllowlistChange> {
	analytics.track({ name: 'allowlist_entry_save_submitted', mode, input });
	let change: AllowlistChange;
	try {
		change = await api.saveAllowlistEntry(organizationId, matrixUserId, values);
	} catch (error: unknown) {
		analytics.track({ name: 'allowlist_entry_save_failed', mode, code: 'platform' });
		throw error;
	}
	analytics.track(
		isChangeDone(change)
			? { name: 'allowlist_entry_save_succeeded', mode, hasChanged: change.kind === 'applied' }
			: { name: 'allowlist_entry_save_failed', mode, code: computeEntryFailureCode(change) }
	);
	return change;
}
