import {
	useRef,
	useState,
	type ChangeEvent,
	type FormEvent,
	type MouseEvent,
	type ReactElement
} from 'react';

import { Filter, Icon } from '@linagora/twake-icons';
import { Button, TextField } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import { isOrganizationId } from '@/domain/organization';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';

export interface TraceFilterProps {
	// The organization the trace is narrowed to, or null for every one.
	readonly organizationId: string | null;
	// What the address holds when it is no organization's id: the field shows it, refused. The
	// screen gives the form a `key` that changes with both, so that the field shows what the address
	// holds again after a step back.
	readonly refused: string | null;
	readonly onApply: (organizationId: string, input: InputKind) => void;
	readonly onClear: (input: InputKind) => void;
}

// The form that narrows the trace to the organization whose id is typed in it, or, with the field
// emptied, back to every one.
export function TraceFilter({
	organizationId,
	refused,
	onApply,
	onClear
}: TraceFilterProps): ReactElement {
	const { t } = useMessages();
	const [value, setValue] = useState(refused ?? organizationId ?? '');
	const [hasProblem, setHasProblem] = useState(refused !== null);
	const input = useRef<HTMLInputElement | null>(null);
	// How the person asked, which the click on the submit button tells before the form submits: the
	// Enter key in the field clicks it with no pointer.
	const submitInput = useRef<InputKind>('pointer');

	const handleChange = (event: ChangeEvent<HTMLInputElement>): void => {
		setValue(event.target.value);
		setHasProblem(false);
	};
	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const text = value.trim();
		if (text === '') {
			if (organizationId !== null) onClear(submitInput.current);
			return;
		}
		if (!isOrganizationId(text)) {
			setHasProblem(true);
			// The field that is wrong takes the focus, as a value of the creation's form does.
			input.current?.focus();
			return;
		}
		onApply(text, submitInput.current);
	};
	const handleClear = (event: MouseEvent<HTMLButtonElement>): void => {
		onClear(readInputKind(event));
	};

	return (
		<form
			noValidate
			aria-label={t('trace.filter.label')}
			className="u-mb-1"
			data-testid="trace-filter"
			onSubmit={handleSubmit}
		>
			<div className="u-maw-6">
				<TextField
					label={t('trace.filter.label')}
					value={value}
					onChange={handleChange}
					error={hasProblem}
					// A problem is a new element, which a screen reader announces as it comes.
					helperText={
						hasProblem ? (
							<span key="problem" role="alert" data-testid="trace-filter-organization-error">
								{t('trace.filter.problem')}
							</span>
						) : (
							<span key="hint" data-testid="trace-filter-organization-hint">
								{t('trace.filter.hint')}
							</span>
						)
					}
					inputRef={input}
					fullWidth
					margin="normal"
					slotProps={{
						htmlInput: {
							'data-testid': 'trace-filter-organization',
							autoComplete: 'off',
							spellCheck: false
						}
					}}
				/>
			</div>
			<div className="u-flex u-flex-wrap">
				<Button
					type="submit"
					variant="contained"
					className="u-mr-1"
					startIcon={<Icon icon={Filter} aria-hidden="true" />}
					data-testid="trace-filter-submit"
					onClick={handleSubmitClick}
				>
					{t('trace.filter.submit')}
				</Button>
				{organizationId === null ? null : (
					<Button variant="outlined" data-testid="trace-filter-clear" onClick={handleClear}>
						{t('trace.filter.clear')}
					</Button>
				)}
			</div>
		</form>
	);
}
