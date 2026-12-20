import {
	useCallback,
	useId,
	useRef,
	useState,
	type Dispatch,
	type FormEvent,
	type MouseEvent,
	type RefCallback,
	type RefObject,
	type SetStateAction
} from 'react';

import type { EntryMode, EntryProblemKind, InputKind } from '@/application/analytics/events';
import {
	checkEntryValues,
	isChangeDone,
	type AllowlistChange,
	type ConnectedTenant,
	type DoneChange,
	type EntryProblems,
	type EntryValues
} from '@/domain/allowlist';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useSaveEntry } from '@/ui/sections/allowlist/queries';

export interface UseEntryFormOptions {
	readonly organizationId: string;
	readonly matrixUserId: string;
	readonly mode: EntryMode;
	// The tenants the entry may name, which the bridge holds.
	readonly tenants: readonly ConnectedTenant[];
	// What the form starts with: the entry's own values, or the defaults of a new one.
	readonly initial: EntryValues;
	// The platform answered that the bridge runs with the change, or that the entry was as asked.
	readonly onDone: (change: DoneChange) => void;
}

export interface EntryForm {
	readonly formId: string;
	readonly values: EntryValues;
	readonly setValues: Dispatch<SetStateAction<EntryValues>>;
	readonly problems: EntryProblems;
	// The address's field, which takes the focus as the form opens.
	readonly addressRef: RefCallback<HTMLInputElement>;
	readonly firstTenantRef: RefObject<HTMLInputElement | null>;
	// The platform is saving: it answers once the bridge runs with the change.
	readonly isPending: boolean;
	// What the platform answered, and whether it did not.
	readonly change: AllowlistChange | null;
	readonly isError: boolean;
	readonly handleSubmit: (event: FormEvent<HTMLFormElement>) => void;
	// Notes how the person asked, which the click on the submit button tells before the form submits.
	readonly handleSubmitClick: (event: MouseEvent<HTMLButtonElement>) => void;
	// Reports the tick or the untick of a tenant's box.
	readonly handleTenantToggled: (isChecked: boolean, input: InputKind) => void;
}

function toProblemKind(problems: EntryProblems): EntryProblemKind {
	if (problems.address === true && problems.tenants === true) return 'both';
	return problems.address === true ? 'address' : 'tenants';
}

// What an entry's form does, whether the entry is added or changed: it checks the two values where
// they are typed, asks the platform to save them, and keeps what the platform answers, a refusal
// to correct or the time the bridge applied the change.
export function useEntryForm({
	organizationId,
	matrixUserId,
	mode,
	tenants,
	initial,
	onDone
}: UseEntryFormOptions): EntryForm {
	const analytics = useAnalytics();
	const save = useSaveEntry(organizationId);
	const [values, setValues] = useState<EntryValues>(initial);
	const [problems, setProblems] = useState<EntryProblems>({});
	const address = useRef<HTMLInputElement | null>(null);
	const keepAddress = useCallback((element: HTMLInputElement | null) => {
		address.current = element;
		element?.focus();
	}, []);
	const firstTenantRef = useRef<HTMLInputElement>(null);
	const submitInput = useRef<InputKind>('pointer');
	const formId = useId();

	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	const handleTenantToggled = (isChecked: boolean, input: InputKind): void => {
		analytics.track({ name: 'allowlist_entry_tenant_toggled', mode, isChecked, input });
	};
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		if (save.isPending) return;
		const found = checkEntryValues(values);
		setProblems(found);
		if (found.address === true || found.tenants === true) {
			analytics.track({
				name: 'allowlist_entry_save_rejected',
				mode,
				problem: toProblemKind(found),
				input: submitInput.current
			});
			// The first wrong value takes the focus: the address, which comes first, then the tenants.
			(found.address === true ? address.current : firstTenantRef.current)?.focus();
			return;
		}
		save.mutate(
			{
				organizationId,
				matrixUserId,
				mode,
				// The tenants in the bridge's order, whichever order they were ticked in.
				values: {
					email: values.email.trim(),
					tenantIds: tenants.filter(({ id }) => values.tenantIds.includes(id)).map(({ id }) => id)
				},
				input: submitInput.current
			},
			{
				onSuccess: (change) => {
					if (isChangeDone(change)) onDone(change);
				}
			}
		);
	};
	return {
		formId,
		values,
		setValues: (next) => {
			setValues(next);
			setProblems({});
		},
		problems,
		addressRef: keepAddress,
		firstTenantRef,
		isPending: save.isPending,
		change: save.data ?? null,
		isError: save.isError,
		handleSubmit,
		handleSubmitClick,
		handleTenantToggled
	};
}
