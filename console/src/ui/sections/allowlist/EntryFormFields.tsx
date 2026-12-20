import type {
	ChangeEvent,
	FormEvent,
	InputHTMLAttributes,
	MouseEvent,
	ReactElement,
	Ref
} from 'react';

import {
	Checkbox,
	FormControl,
	FormControlLabel,
	FormGroup,
	FormHelperText,
	FormLabel,
	TextField
} from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { ConnectedTenant, EntryProblems, EntryValues } from '@/domain/allowlist';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';

export interface EntryFormFieldsProps {
	readonly formId: string;
	// The tenants the entry may name, which the bridge holds.
	readonly tenants: readonly ConnectedTenant[];
	readonly values: EntryValues;
	readonly problems: EntryProblems;
	// The platform is saving: nothing changes meanwhile.
	readonly disabled: boolean;
	readonly addressRef: Ref<HTMLInputElement>;
	// The first tenant's box, which takes the focus when no tenant is ticked.
	readonly firstTenantRef: Ref<HTMLInputElement>;
	readonly onChange: (values: EntryValues) => void;
	// A tenant's box was ticked or unticked, by a pointer, a touch or the keyboard.
	readonly onTenantToggled: (isChecked: boolean, input: InputKind) => void;
	readonly onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

// What a checkbox's input is given, through its slot: a `data-testid`, which the typed slot does not
// take as a literal (docs/twake-mui-gaps.md), a ref where one is wanted, and the click that tells
// how the box was ticked.
function makeInputProps(
	testId: string,
	ref: Ref<HTMLInputElement> | undefined,
	onClick: (event: MouseEvent<HTMLInputElement>) => void
): InputHTMLAttributes<HTMLInputElement> & {
	readonly 'data-testid': string;
	readonly ref?: Ref<HTMLInputElement> | undefined;
} {
	return { 'data-testid': testId, ref, onClick };
}

// The two values of an entry that an organization admin changes: the address that the person's
// Teams accounts carry, and the tenants where they have one.
export function EntryFormFields({
	formId,
	tenants,
	values,
	problems,
	disabled,
	addressRef,
	firstTenantRef,
	onChange,
	onTenantToggled,
	onSubmit
}: EntryFormFieldsProps): ReactElement {
	const { t } = useMessages();
	const handleAddress = (event: ChangeEvent<HTMLInputElement>): void => {
		onChange({ ...values, email: event.target.value });
	};
	const toggleTenant = (tenantId: string, isChecked: boolean): void => {
		const others = values.tenantIds.filter((id) => id !== tenantId);
		onChange({ ...values, tenantIds: isChecked ? [...others, tenantId] : others });
	};
	const handleTenantClick = (event: MouseEvent<HTMLInputElement>): void => {
		onTenantToggled(event.currentTarget.checked, readInputKind(event));
	};
	return (
		<form id={formId} noValidate onSubmit={onSubmit}>
			<TextField
				label={t('allowlist.form.address')}
				type="email"
				value={values.email}
				onChange={handleAddress}
				error={problems.address === true}
				helperText={
					<span data-testid={problems.address === true ? 'entry-address-error' : undefined}>
						{problems.address === true
							? t('allowlist.form.problemAddress')
							: t('allowlist.form.addressHint')}
					</span>
				}
				disabled={disabled}
				inputRef={addressRef}
				required
				fullWidth
				margin="normal"
				slotProps={{
					htmlInput: { 'data-testid': 'entry-address', spellCheck: false, autoComplete: 'off' }
				}}
			/>
			<FormControl
				component="fieldset"
				error={problems.tenants === true}
				disabled={disabled}
				fullWidth
				margin="normal"
			>
				<FormLabel component="legend">{t('allowlist.form.tenants')}</FormLabel>
				<FormGroup>
					{tenants.map((tenant, index) => (
						<FormControlLabel
							key={tenant.id}
							label={t('allowlist.form.tenantOption', {
								name: tenant.name,
								role: t(tenant.role === 'home' ? 'allowlist.form.home' : 'allowlist.form.partner')
							})}
							control={
								<Checkbox
									checked={values.tenantIds.includes(tenant.id)}
									onChange={(event) => {
										toggleTenant(tenant.id, event.target.checked);
									}}
									slotProps={{
										input: makeInputProps(
											`entry-tenant-${tenant.id}`,
											index === 0 ? firstTenantRef : undefined,
											handleTenantClick
										)
									}}
								/>
							}
						/>
					))}
				</FormGroup>
				<FormHelperText data-testid={problems.tenants === true ? 'entry-tenants-error' : undefined}>
					{problems.tenants === true
						? t('allowlist.form.problemTenants')
						: t('allowlist.form.tenantsHint')}
				</FormHelperText>
			</FormControl>
		</form>
	);
}
