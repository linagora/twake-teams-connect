import type { ReactElement, ReactNode } from 'react';

import { Alert, AlertTitle } from '@linagora/twake-mui';

import type { BridgeCreation } from '@/application/ports/console-api';
import { useMessages } from '@/ui/i18n/use-messages';
import { useOrganizationLabels } from '@/ui/sections/organizations/use-labels';

export interface CreationAnswerProps {
	readonly creation: BridgeCreation | undefined;
	// The platform did not answer, or answered what the console cannot read.
	readonly isError: boolean;
}

interface AnswerAlertProps {
	readonly severity: 'error' | 'warning';
	readonly children: ReactNode;
}

// A creation that did not end in a bridge, as the form shows it above the values to correct.
function AnswerAlert({ severity, children }: AnswerAlertProps): ReactElement {
	return (
		<Alert severity={severity} className="u-mt-1" data-testid="create-bridge-failure">
			{children}
		</Alert>
	);
}

// What the platform answered to the creation, or that it did not.
export function CreationAnswer({ creation, isError }: CreationAnswerProps): ReactElement | null {
	const { t } = useMessages();
	const labels = useOrganizationLabels();
	if (isError)
		return <AnswerAlert severity="error">{t('organizations.create.platform')}</AnswerAlert>;
	switch (creation?.kind) {
		case undefined:
			return null;
		case 'created':
			return (
				<Alert severity="success" role="status" className="u-mt-1" data-testid="create-bridge-done">
					{t(
						creation.bridge.state === 'running'
							? 'organizations.create.doneRunning'
							: 'organizations.create.done'
					)}
				</Alert>
			);
		case 'exists':
			return <AnswerAlert severity="warning">{t('organizations.create.exists')}</AnswerAlert>;
		case 'not found':
			return <AnswerAlert severity="warning">{t('organizations.create.notFound')}</AnswerAlert>;
		case 'invalid':
			return (
				<AnswerAlert severity="error">
					{t('organizations.create.invalid', {
						issues: creation.issues
							.map(({ path, message }) => (path === '' ? message : `${path}: ${message}`))
							.join('; ')
					})}
				</AnswerAlert>
			);
		case 'failed':
			return (
				<AnswerAlert severity="error">
					<AlertTitle>
						{t('organizations.bridge.failedAt', { step: labels.step(creation.step) })}
					</AlertTitle>
					{creation.reason}
				</AnswerAlert>
			);
	}
}
