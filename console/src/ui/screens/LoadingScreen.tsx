import type { ReactElement } from 'react';

import { CircularProgress, Container, Typography } from '@linagora/twake-mui';

import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { useMessages } from '@/ui/i18n/use-messages';

export function LoadingScreen(): ReactElement {
	const { t } = useMessages();
	useDocumentTitle(t('common.loading'));
	return (
		<Container component="main" className="u-pv-3 u-ta-center">
			<div role="status" data-testid="loading">
				<CircularProgress aria-hidden="true" />
				<Typography>{t('common.loading')}</Typography>
			</div>
		</Container>
	);
}
