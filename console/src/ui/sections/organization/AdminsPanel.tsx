import type { ReactElement } from 'react';

import { List, Typography } from '@linagora/twake-mui';

import { sortAdmins, type OrganizationAdmin, type OrganizationAdmins } from '@/domain/organization';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { Panel } from '@/ds/Panel/Panel';
import { StatusChip } from '@/ds/StatusChip/StatusChip';
import type { MessageKey } from '@/ui/i18n/messages';
import { useMessages } from '@/ui/i18n/use-messages';

export interface AdminsPanelProps {
	readonly admins: OrganizationAdmins;
}

// What the panel says in place of a list: that the directory lists none, or why it gives none.
const NOTICE_KEYS: Readonly<Record<OrganizationAdmins['state'], MessageKey>> = {
	listed: 'organization.admins.empty',
	unavailable: 'organization.admins.unavailable',
	unknown: 'organization.admins.unknown',
	unconfigured: 'organization.admins.unconfigured'
};

function AdminRow({ admin }: { readonly admin: OrganizationAdmin }): ReactElement {
	const { t } = useMessages();
	return (
		<DetailRow
			title={admin.displayName}
			details={admin.mail ?? t('organization.admins.noAddress')}
			aside={
				<>
					<StatusChip
						tone="neutral"
						label={
							admin.role === 'owner'
								? t('organization.admins.owner')
								: t('organization.admins.admin')
						}
					/>
					{admin.status === 'disabled' ? (
						<StatusChip
							tone="warning"
							label={t('organization.admins.disabled')}
							data-testid={`admin-${admin.uid}-disabled`}
						/>
					) : null}
				</>
			}
			data-testid={`admin-${admin.uid}`}
		/>
	);
}

// The people whom Twake Workplace's directory lists as owner or admin of the organization: it keeps
// who they are, not this console.
export function AdminsPanel({ admins }: AdminsPanelProps): ReactElement {
	const { t, lang } = useMessages();
	const collator = new Intl.Collator(lang);
	return (
		<Panel
			title={t('organization.admins.title')}
			headingId="organization-admins-title"
			description={t('organization.admins.description')}
			data-testid="organization-admins"
		>
			{admins.state === 'listed' && admins.admins.length > 0 ? (
				<List disablePadding aria-labelledby="organization-admins-title" data-testid="admins-list">
					{sortAdmins(admins.admins, collator.compare).map((admin) => (
						<AdminRow key={admin.uid} admin={admin} />
					))}
				</List>
			) : (
				<Typography className="u-p-1-half" role="status" data-testid={`admins-${admins.state}`}>
					{t(NOTICE_KEYS[admins.state])}
				</Typography>
			)}
		</Panel>
	);
}
