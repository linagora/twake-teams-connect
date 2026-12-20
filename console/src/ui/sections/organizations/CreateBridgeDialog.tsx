import { useId, useRef, useState, type FormEvent, type MouseEvent, type ReactElement } from 'react';

import { Button, CircularProgress, StandardDialog, Typography } from '@linagora/twake-mui';

import type { InputKind } from '@/application/analytics/events';
import type { BridgeCreation } from '@/application/ports/console-api';
import {
	checkBridgeValues,
	computeOrganizationName,
	isCreationResumed,
	type BridgeValueName,
	type BridgeValueProblem,
	type BridgeValues,
	type Organization
} from '@/domain/organization';
import { useAnalytics } from '@/ui/analytics-context';
import { readDismissalKind, readInputKind } from '@/ui/hooks/input-kind';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';
import { BridgeValueField } from '@/ui/sections/organizations/BridgeValueField';
import { CreationAnswer } from '@/ui/sections/organizations/CreationAnswer';
import { useCreateBridge } from '@/ui/sections/organizations/queries';

export interface CreateBridgeDialogProps {
	// The organization whose bridge the platform admin creates, which has values to propose.
	readonly organization: Organization;
	// Called as the person leaves the dialog. `answered` is true once the platform made the bridge or
	// said that it needs none: the screen then takes the focus to the organization's row, whose action
	// has gone.
	readonly onClose: (answered: boolean) => void;
}

type Problems = Partial<Record<BridgeValueName, BridgeValueProblem>>;

const NO_VALUES: BridgeValues = { serverName: '', homeserverUrl: '', twakeChatUrl: '' };

interface FieldTexts {
	readonly name: BridgeValueName;
	// What the journeys call the field (pages/README.md).
	readonly testId: string;
	readonly label: MessageKey;
	readonly hint: MessageKey;
}

const FIELDS: readonly FieldTexts[] = [
	{
		name: 'serverName',
		testId: 'server-name',
		label: 'organizations.create.serverName',
		hint: 'organizations.create.serverNameHint'
	},
	{
		name: 'homeserverUrl',
		testId: 'homeserver-url',
		label: 'organizations.create.homeserverUrl',
		hint: 'organizations.create.homeserverUrlHint'
	},
	{
		name: 'twakeChatUrl',
		testId: 'twake-chat-url',
		label: 'organizations.create.twakeChatUrl',
		hint: 'organizations.create.twakeChatUrlHint'
	}
];

const PROBLEM_TEXTS: Readonly<Record<BridgeValueProblem, MessageKey>> = {
	'server name': 'organizations.create.problemServerName',
	address: 'organizations.create.problemAddress'
};

// Whether the platform's answer ends what the dialog is for: it made the bridge, or says that the
// organization has one, or that the control plane deploys it no more. The other answers leave the
// values to correct.
function isFinal(creation: BridgeCreation | undefined): boolean {
	return (
		creation?.kind === 'created' || creation?.kind === 'exists' || creation?.kind === 'not found'
	);
}

// The form where a platform admin corrects the values a bridge is created with, asks for it, and
// follows the platform to its end or to the step it stopped at.
export function CreateBridgeDialog({
	organization,
	onClose
}: CreateBridgeDialogProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const create = useCreateBridge();
	const [values, setValues] = useState<BridgeValues>(organization.proposal ?? NO_VALUES);
	const [problems, setProblems] = useState<Problems>({});
	const inputs = useRef<Partial<Record<BridgeValueName, HTMLInputElement | null>>>({});
	// How the person asked, which the click on the submit button tells before the form submits.
	const submitInput = useRef<InputKind>('pointer');
	const hasTakenFocus = useRef(false);
	const formId = useId();
	const introId = useId();
	const creation = create.data;
	const isPending = create.isPending;
	const isDone = isFinal(creation);
	const domain = computeOrganizationName(organization);

	// The dialog opens on its first value, which a platform admin corrects most often. Its content
	// mounts in a portal, after the dialog does, so that the field takes the focus as it mounts.
	const keepInput = (name: BridgeValueName, element: HTMLInputElement | null): void => {
		inputs.current[name] = element;
		if (name === FIELDS[0]?.name && element !== null && !hasTakenFocus.current) {
			hasTakenFocus.current = true;
			element.focus();
		}
	};
	const leave = (input: InputKind): void => {
		// The platform's answer to a creation under way is what the person is here to read.
		if (isPending) return;
		analytics.track({
			name: isDone ? 'bridge_creation_closed' : 'bridge_creation_cancelled',
			input
		});
		onClose(isDone);
	};
	const handleDismiss = (event: object, reason?: string): void => {
		leave(readDismissalKind(event, reason));
	};
	const handleLeave = (event: MouseEvent<HTMLButtonElement>): void => {
		leave(readInputKind(event));
	};
	const handleSubmitClick = (event: MouseEvent<HTMLButtonElement>): void => {
		submitInput.current = readInputKind(event);
	};
	const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
		event.preventDefault();
		const found = checkBridgeValues(values);
		setProblems(found);
		const first = FIELDS.find(({ name }) => found[name] !== undefined);
		if (first !== undefined) {
			inputs.current[first.name]?.focus();
			return;
		}
		create.mutate({ organizationId: organization.id, values, input: submitInput.current });
	};
	const handleChange = (name: BridgeValueName, value: string): void => {
		setValues((current) => ({ ...current, [name]: value }));
		setProblems((current) => ({ ...current, [name]: undefined }));
	};
	const describeProblem = (name: BridgeValueName): string | null => {
		const problem = problems[name];
		return problem === undefined ? null : t(PROBLEM_TEXTS[problem]);
	};

	return (
		<StandardDialog
			open
			size="medium"
			aria-describedby={introId}
			onClose={handleDismiss}
			title={t(
				isCreationResumed(organization)
					? 'organizations.create.titleAgain'
					: 'organizations.create.title'
			)}
			content={
				<>
					<div id={introId}>
						<Typography variant="subtitle2" data-testid="create-bridge-organization">
							{domain}
						</Typography>
						{creation?.kind === 'created' ? null : (
							<Typography>{t('organizations.create.intro')}</Typography>
						)}
					</div>
					<div role="status" data-testid="create-bridge-progress">
						{isPending ? (
							<div className="u-flex u-flex-items-center u-mt-1">
								<CircularProgress size={20} className="u-mr-1" />
								<Typography>{t('organizations.create.progress')}</Typography>
							</div>
						) : null}
					</div>
					<CreationAnswer creation={creation} isError={create.isError} />
					{creation?.kind === 'created' ? null : (
						<form id={formId} noValidate onSubmit={handleSubmit}>
							{FIELDS.map((field) => (
								<BridgeValueField
									key={field.name}
									testId={field.testId}
									label={t(field.label)}
									hint={t(field.hint)}
									value={values[field.name]}
									problem={describeProblem(field.name)}
									disabled={isPending || isDone}
									inputRef={(element) => {
										keepInput(field.name, element);
									}}
									onChange={(value) => {
										handleChange(field.name, value);
									}}
								/>
							))}
						</form>
					)}
				</>
			}
			actions={
				isDone ? (
					<Button variant="contained" data-testid="create-bridge-close" onClick={handleLeave}>
						{t('organizations.create.close')}
					</Button>
				) : (
					<>
						<Button
							variant="outlined"
							data-testid="create-bridge-cancel"
							disabled={isPending}
							onClick={handleLeave}
						>
							{t('organizations.create.cancel')}
						</Button>
						<Button
							type="submit"
							form={formId}
							variant="contained"
							data-testid="create-bridge-submit"
							disabled={isPending}
							onClick={handleSubmitClick}
						>
							{t('organizations.create.submit')}
						</Button>
					</>
				)
			}
		/>
	);
}
