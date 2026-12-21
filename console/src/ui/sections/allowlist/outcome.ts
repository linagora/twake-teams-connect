import type { DoneChange } from '@/domain/allowlist';

// What the person is told, once a change of the allowlist ended in the bridge running with it: whom
// it was about, what was done, and when the bridge applied it.
export interface ChangeOutcome {
	// A change that changed nothing, as the entry was as asked already, is told as `unchanged`.
	readonly kind: 'added' | 'changed' | 'removed' | 'unchanged';
	readonly name: string;
	// When the platform answered that the bridge runs with the change, in ISO 8601: null for a change
	// that changed nothing, for which the bridge started nothing again.
	readonly appliedAt: string | null;
}

// What a change that the platform answered is told as, for the person and what was done.
export function makeOutcome(
	kind: 'added' | 'changed' | 'removed',
	name: string,
	change: DoneChange
): ChangeOutcome {
	return change.kind === 'applied'
		? { kind, name, appliedAt: change.appliedAt }
		: { kind: 'unchanged', name, appliedAt: null };
}
