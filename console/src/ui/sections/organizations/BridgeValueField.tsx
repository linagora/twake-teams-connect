import type { ChangeEvent, ReactElement, Ref } from 'react';

import { TextField } from '@linagora/twake-mui';

export interface BridgeValueFieldProps {
	// What the journeys call the field in its `data-testid`s: `create-bridge-<testId>` and
	// `create-bridge-<testId>-error`.
	readonly testId: string;
	readonly label: string;
	readonly hint: string;
	readonly value: string;
	// What is wrong with the value, worded for the person, or null.
	readonly problem: string | null;
	readonly disabled: boolean;
	readonly inputRef: Ref<HTMLInputElement>;
	readonly onChange: (value: string) => void;
}

// One of the values a bridge is created with: a text field whose hint gives way to what is wrong
// with the value, which a screen reader reads with the field.
export function BridgeValueField({
	testId,
	label,
	hint,
	value,
	problem,
	disabled,
	inputRef,
	onChange
}: BridgeValueFieldProps): ReactElement {
	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		onChange(event.target.value);
	};
	return (
		<TextField
			label={label}
			value={value}
			onChange={handleChange}
			error={problem !== null}
			helperText={
				<span data-testid={`create-bridge-${testId}-${problem === null ? 'hint' : 'error'}`}>
					{problem ?? hint}
				</span>
			}
			disabled={disabled}
			inputRef={inputRef}
			required
			fullWidth
			margin="normal"
			slotProps={{
				htmlInput: { 'data-testid': `create-bridge-${testId}`, spellCheck: false }
			}}
		/>
	);
}
