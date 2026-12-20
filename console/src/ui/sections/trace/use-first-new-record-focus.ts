import { useCallback, useEffect, useRef } from 'react';

import type { TraceRecord } from '@/domain/trace';

// Hands a row's element to the screen, and takes it back, with null, when the row goes.
export type RegisterRow = (recordId: number, row: HTMLTableRowElement | null) => void;

export interface FirstNewRecordFocus {
	readonly registerRow: RegisterRow;
	// The person asked for older records while the table showed `shown`: once more are shown, the
	// focus goes to the first of them, which the button they pressed is below.
	readonly focusFirstRecordAfter: (shown: number) => void;
	// The older records did not come, and the focus stays where it is.
	readonly cancelFocus: () => void;
}

// Takes the focus to the first of the records an older page adds to the table, so that a person who
// asks for them with the keyboard or a screen reader reads on from there and does not search for
// where they begin.
export function useFirstNewRecordFocus(records: readonly TraceRecord[]): FirstNewRecordFocus {
	const rows = useRef(new Map<number, HTMLTableRowElement>());
	// How many records the table showed when the older ones were asked for, or null when they were not.
	const shownBefore = useRef<number | null>(null);

	const registerRow = useCallback<RegisterRow>((recordId, row) => {
		if (row === null) rows.current.delete(recordId);
		else rows.current.set(recordId, row);
	}, []);
	const focusFirstRecordAfter = useCallback((shown: number) => {
		shownBefore.current = shown;
	}, []);
	const cancelFocus = useCallback(() => {
		shownBefore.current = null;
	}, []);

	useEffect(() => {
		const before = shownBefore.current;
		if (before === null || records.length <= before) return;
		const first = records[before];
		const row = first === undefined ? undefined : rows.current.get(first.id);
		if (row === undefined) return;
		row.focus();
		shownBefore.current = null;
	}, [records]);

	return { registerRow, focusFirstRecordAfter, cancelFocus };
}
