import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react';

import { Copy, Icon } from '@linagora/twake-icons';
import { Button, Paper, TextField, Typography } from '@linagora/twake-mui';

import type { GivenConnection } from '@/domain/tenants';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDateTimeFormat } from '@/ui/i18n/use-date-time-format';
import { useMessages } from '@/ui/i18n/use-messages';

export interface GivenConnectionBoxProps {
	readonly connection: GivenConnection;
	readonly onHide: () => void;
}

type CopyOutcome = 'copied' | 'failed' | null;

// A connection URL that the platform just gave, which only this box shows: the platform keeps a hash
// of its token, not the URL. The person copies it, and sees until when it works.
export function GivenConnectionBox({ connection, onHide }: GivenConnectionBoxProps): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const formatDate = useDateTimeFormat({ timeZone: 'UTC', dateStyle: 'long' });
	const [outcome, setOutcome] = useState<CopyOutcome>(null);
	const title = useRef<HTMLHeadingElement>(null);
	// The box comes where the focus is not, as the answer of a request: the focus goes to it, so that
	// what it holds is read and the URL is the next thing to copy.
	useEffect(() => {
		title.current?.focus();
	}, []);
	const handleHide = (event: MouseEvent<HTMLButtonElement>): void => {
		analytics.track({ name: 'connection_url_hidden', input: readInputKind(event) });
		onHide();
	};
	const handleCopy = async (event: MouseEvent<HTMLButtonElement>): Promise<void> => {
		const input = readInputKind(event);
		try {
			await navigator.clipboard.writeText(connection.url);
			analytics.track({ name: 'connection_url_copied', input });
			setOutcome('copied');
		} catch {
			analytics.track({ name: 'connection_url_copy_failed' });
			setOutcome('failed');
		}
	};
	return (
		<Paper variant="outlined" className="u-p-1-half u-mt-1" data-testid="given-connection">
			<Typography
				ref={title}
				component="h3"
				variant="subtitle1"
				tabIndex={-1}
				data-testid="given-connection-title"
			>
				{t(
					connection.role === 'home'
						? 'tenants.connect.givenTitleHome'
						: 'tenants.connect.givenTitlePartner'
				)}
			</Typography>
			<div className="u-flex u-flex-items-center u-flex-wrap u-mt-half">
				<TextField
					label={t('tenants.connect.urlLabel')}
					value={connection.url}
					size="small"
					className="u-flex-grow-1 u-mr-1"
					slotProps={{
						htmlInput: { readOnly: true, spellCheck: false, 'data-testid': 'given-connection-url' }
					}}
				/>
				<Button
					variant="contained"
					startIcon={<Icon icon={Copy} aria-hidden="true" />}
					data-testid="given-connection-copy"
					onClick={(event) => {
						void handleCopy(event);
					}}
				>
					{t('tenants.connect.copy')}
				</Button>
			</div>
			<div role="status" data-testid="given-connection-copy-status">
				{outcome === null ? null : (
					<Typography color={outcome === 'copied' ? 'text.primary' : 'error'} className="u-mt-half">
						{t(outcome === 'copied' ? 'tenants.connect.copied' : 'tenants.connect.copyFailed')}
					</Typography>
				)}
			</div>
			<Typography className="u-mt-half" data-testid="given-connection-expiry">
				{t('tenants.connect.expires', { date: formatDate(connection.expiresAt) })}
			</Typography>
			<Typography variant="body2" color="text.secondary">
				{t('tenants.connect.shownOnce')}
			</Typography>
			<Button
				variant="outlined"
				size="small"
				className="u-mt-1"
				data-testid="given-connection-hide"
				onClick={handleHide}
			>
				{t('tenants.connect.hide')}
			</Button>
		</Paper>
	);
}
