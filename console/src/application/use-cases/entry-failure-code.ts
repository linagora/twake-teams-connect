import type { EntryFailureCode } from '@/application/analytics/events';
import type { FailedChange } from '@/domain/allowlist';

// Why a change of an entry did not end in the bridge running with it, as the analytics tell it.
export function computeEntryFailureCode(change: FailedChange): EntryFailureCode {
	switch (change.kind) {
		case 'refused':
		case 'not found':
		case 'not listed':
			return 'refused';
		case 'not running':
			return 'not_running';
		case 'directory unavailable':
			return 'directory';
		case 'failed':
			return 'step';
	}
}
