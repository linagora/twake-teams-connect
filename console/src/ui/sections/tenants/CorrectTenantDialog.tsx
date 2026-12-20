import { useId, useRef, useState, type FormEvent, type MouseEvent, type ReactElement } from 'react';

import {
	Alert,
	Button,
	CircularProgress,
	StandardDialog,
	TextField,
	Typography
} from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { TenantChange } from '@/application/ports/console-api';
import type { Tenant } from '@/domain/organization';
import {
	checkTenantValues,
	formatEmailDomains,
	parseEmailDomains,
	type TenantChangeProgress,
	type TenantValueName,
	type TenantValueProblem,
	type TenantValues
} from '@/domain/tenants';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationId } from '@/ui/organization/queries';
import { useCorrectTenant } from '@/ui/sections/tenants/queries';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

// What the platform saved of a correction: the name the tenant has now, and what the bridge does next.
export interface SavedCorrection {
	readonly name: string;
	readonly progress: TenantChangeProgress;
}

export interface CorrectTenantDialogProps {
	// The tenant whose name and email domains the person corrects.
	readonly tenant: Tenant;
	// Called as the person leaves the dialog: with what the bridge does next once the platform saved
	// the correction, or with null when they leave without one.
	readonly onClose: (saved: SavedCorrection | null) => void;
}

type Problems = Partial<Record<TenantValueName, TenantValueProblem>>;

// What the platform answered to a correction that it did not save, which the dialog tells above the
// values to correct, with the two that the dialog finds by itself or cannot place: nothing changed,
// or the platform refused the values and named none to blame.
type Refusal = Exclude<TenantChange, { kind: 'saved' | 'invalid' }> | 'unchanged' | 'unplaced';

// Whether the person changed nothing: the platform would restart the bridge for nothing.
function isUnchanged(tenant: Tenant, values: TenantValues): boolean {
	return (
		values.name.trim() === tenant.name &&
		parseEmailDomains(values.emailDomains).join('\n') === tenant.emailDomains.join('\n')
	);
}

// The form where a person corrects the name and the email domains of a tenant by hand, and follows
// the platform to its answer.
export function CorrectTenantDialog({ tenant, onClose }: CorrectTenantDialogProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	const analytics = useAnalytics();
	const organizationId = useOrganizationId();
	const correct = useCorrectTenant(organizationId);
	const [values, setValues] = useState<TenantValues>({
		name: tenant.name,
		emailDomains: formatEmailDomains(tenant.emailDomains)
	});
	const [problems, setProblems] = useState<Problems>({});
	const [refusal, setRefusal] = useState<Refusal | null>(null);
	const nameInput = useRef<HTMLInputElement | null>(null);
	const domainsInput = useRef<HTMLTextAreaElement | null>(null);
	const submitInput = useRef<InputKind>('pointer');
	const hasTakenFocus = useRef(false);
	const formId = useId();
	const introId = useId();
	const isPending = correct.isPending;

	// The dialog opens on the name, which its content mounts in a portal, after the dialog does.
	const keepNameInput = (element: HTMLInputElement | null): void => {
		nameInput.current = element;
		if (element !== null && !hasTakenFocus.current) {
			hasTakenFocus.current = true;
			element.focus();
		}
	};
	const leave = (input: InputKind): void => {
		// The platform's answer to a correction under way is what the person is here to read.
		if (isPending) return;
		analytics.track({ name: 'tenant_correction_cancelled', input });
		onClose(null);
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleCancel = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};
	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		setRefusal(null);
		const found = checkTenantValues(values);
		setProblems(found);
		if (found.name !== undefined) {
			nameInput.current?.focus();
			return;
		}
		if (found.emailDomains !== undefined) {
			domainsInput.current?.focus();
			return;
		}
		if (isUnchanged(tenant, values)) {
			setRefusal('unchanged');
			return;
		}
		correct.mutate(
			{ organizationId, tenantId: tenant.id, values, input: submitInput.current },
			{
				onSuccess: (change) => {
					if (change.kind === 'saved') {
						onClose({ name: values.name.trim(), progress: change.progress });
					} else if (change.kind === 'invalid') {
						if (change.issues.length === 0) setRefusal('unplaced');
						else {
							setProblems(
								Object.fromEntries(change.issues.map(({ field, problem }) => [field, problem]))
							);
						}
					} else {
						setRefusal(change);
					}
				}
			}
		);
	};
	const handleChange = (name: TenantValueName, value: string): void => {
		setValues((current) => ({ ...current, [name]: value }));
		setProblems((current) => ({ ...current, [name]: undefined }));
		setRefusal(null);
	};
	const describeProblem = (name: TenantValueName): string | null => {
		const problem = problems[name];
		return problem === undefined ? null : labels.problem({ field: name, problem });
	};
	const describeRefusal = (found: Refusal): string => {
		if (found === 'unchanged') return t('tenants.correct.unchanged');
		if (found === 'unplaced') return t('tenants.correct.refused.invalid');
		if (found.kind === 'failed') {
			return t('tenants.correct.failed', { step: labels.step(found.step) });
		}
		return t(
			found.reason === 'not found'
				? 'tenants.correct.refused.notFound'
				: 'tenants.correct.refused.notRunning'
		);
	};
	const nameProblem = describeProblem('name');
	const domainsProblem = describeProblem('emailDomains');

	return (
		<StandardDialog
			open
			size="medium"
			aria-describedby={introId}
			onClose={handleDismiss}
			title={t('tenants.correct.title')}
			content={
				<>
					<div id={introId}>
						<Typography variant="subtitle2" data-testid="correct-tenant-tenant">
							{tenant.name}
						</Typography>
						<Typography>{t('tenants.correct.intro')}</Typography>
					</div>
					<div role="status" data-testid="correct-tenant-progress">
						{isPending ? (
							<div className="u-flex u-flex-items-center u-mt-1">
								<CircularProgress size={20} className="u-mr-1" />
								<Typography>{t('tenants.correct.progress')}</Typography>
							</div>
						) : null}
					</div>
					{refusal === null ? null : (
						<Alert severity="warning" className="u-mt-1" data-testid="correct-tenant-refused">
							{describeRefusal(refusal)}
						</Alert>
					)}
					{correct.isError ? (
						<Alert severity="error" className="u-mt-1" data-testid="correct-tenant-failed">
							{t('tenants.platformChange')}
						</Alert>
					) : null}
					<form id={formId} noValidate onSubmit={handleSubmit}>
						<TextField
							label={t('tenants.correct.name')}
							value={values.name}
							onChange={(event) => {
								handleChange('name', event.target.value);
							}}
							error={nameProblem !== null}
							helperText={
								<span
									data-testid={`correct-tenant-name-${nameProblem === null ? 'hint' : 'error'}`}
								>
									{nameProblem ?? t('tenants.correct.nameHint')}
								</span>
							}
							disabled={isPending}
							inputRef={keepNameInput}
							required
							fullWidth
							margin="normal"
							slotProps={{ htmlInput: { 'data-testid': 'correct-tenant-name', spellCheck: false } }}
						/>
						<TextField
							label={t('tenants.correct.domains')}
							value={values.emailDomains}
							onChange={(event) => {
								handleChange('emailDomains', event.target.value);
							}}
							error={domainsProblem !== null}
							helperText={
								<span
									data-testid={`correct-tenant-domains-${domainsProblem === null ? 'hint' : 'error'}`}
								>
									{domainsProblem ?? t('tenants.correct.domainsHint')}
								</span>
							}
							disabled={isPending}
							inputRef={domainsInput}
							required
							multiline
							minRows={3}
							fullWidth
							margin="normal"
							slotProps={{
								htmlInput: { 'data-testid': 'correct-tenant-domains', spellCheck: false }
							}}
						/>
					</form>
				</>
			}
			actions={
				<>
					<Button
						variant="outlined"
						data-testid="correct-tenant-cancel"
						disabled={isPending}
						onClick={handleCancel}
					>
						{t('tenants.correct.cancel')}
					</Button>
					<Button
						type="submit"
						form={formId}
						variant="contained"
						data-testid="correct-tenant-submit"
						disabled={isPending}
						onClick={handleSubmitClick}
					>
						{t('tenants.correct.submit')}
					</Button>
				</>
			}
		/>
	);
}
