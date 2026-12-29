import type { ReactElement } from 'react';

import { List, Typography } from '@linagora/twake-mui';

import type { Credential, CredentialName, CredentialState } from '@/domain/credentials';
import { DetailRow } from '@/ds/DetailRow/DetailRow';
import { Panel } from '@/ds/Panel/Panel';
import { StatusChip, type StatusTone } from '@/ds/StatusChip/StatusChip';
import type { MessageKey } from '@/ui/i18n/messages';
import { useDateFormats } from '@/ui/i18n/use-date-format';
import { useMessages } from '@/ui/i18n/use-messages';
import { useCredentials } from '@/ui/sections/home/queries';

const NAME_KEYS: Readonly<Record<CredentialName, MessageKey>> = {
	bridge_certificate: 'home.credentials.bridge',
	onboarding_certificate: 'home.credentials.onboarding'
};

const STATES: Readonly<
	Record<CredentialState, { readonly tone: StatusTone; readonly key: MessageKey }>
> = {
	valid: { tone: 'success', key: 'home.credentials.valid' },
	ending: { tone: 'warning', key: 'home.credentials.ending' },
	ended: { tone: 'error', key: 'home.credentials.ended' }
};

function CredentialRow({ credential }: { readonly credential: Credential }): ReactElement {
	const { t } = useMessages();
	const { formatDay } = useDateFormats();
	const { tone, key } = STATES[credential.state];
	const date = formatDay(credential.endsAt);
	return (
		<DetailRow
			title={t(NAME_KEYS[credential.name])}
			details={
				credential.state === 'ended'
					? t('home.credentials.endedOn', { date })
					: t('home.credentials.endsOn', { date })
			}
			aside={<StatusChip tone={tone} label={t(key)} />}
			data-testid={`credential-${credential.name}`}
		/>
	);
}

// When the certificates of LINAGORA's Microsoft apps end, which a platform admin renews: every bridge
// acts through one app, so that all of them stop with its certificate. A platform whose apps have a
// client secret instead has none to tell of.
export function CredentialsPanel(): ReactElement | null {
	const { t } = useMessages();
	const { data, isError } = useCredentials();
	if (data === undefined ? !isError : data.length === 0) return null;
	return (
		<Panel
			title={t('home.credentials.title')}
			headingId="home-credentials-title"
			description={t('home.credentials.description')}
			data-testid="credentials"
		>
			{data === undefined ? (
				<Typography className="u-p-1-half" role="status" data-testid="credentials-unavailable">
					{t('home.credentials.unavailable')}
				</Typography>
			) : (
				<List disablePadding aria-labelledby="home-credentials-title">
					{data.map((credential) => (
						<CredentialRow key={credential.name} credential={credential} />
					))}
				</List>
			)}
		</Panel>
	);
}
