import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import { listTodoSteps, type ConnectionRole } from '@/domain/tenants';
import { Disclosure } from '@/ds/Disclosure/Disclosure';
import { useMessages } from '@/ui/i18n/use-messages';
import { useTenantsLabels } from '@/ui/sections/tenants/use-labels';

export interface TodoStepsProps {
	// What the tenant is in the bridge, which decides what is left to do in it.
	readonly tenantRole: ConnectionRole;
	// The LINAGORA app's id, which the partner tenant's script takes as its `-AppId`.
	readonly appId: string;
	readonly 'data-testid': string;
}

// What is left to do in a connected tenant, which its tenant admin does in their own Microsoft
// tenant: the console writes nothing there.
export function TodoSteps({
	tenantRole,
	appId,
	'data-testid': testId
}: TodoStepsProps): ReactElement {
	const { t } = useMessages();
	const labels = useTenantsLabels();
	return (
		<Disclosure summary={t('tenants.todo.summary')} data-testid={testId}>
			<Typography variant="body2" color="text.secondary">
				{t('tenants.todo.intro')}
			</Typography>
			<ol className="u-mv-half">
				{listTodoSteps(tenantRole).map((step) => (
					<li key={step}>
						<Typography variant="body2">{labels.todo(step)}</Typography>
					</li>
				))}
			</ol>
			{tenantRole === 'partner' ? (
				<Typography variant="body2">{t('tenants.todo.script', { appId })}</Typography>
			) : null}
		</Disclosure>
	);
}
