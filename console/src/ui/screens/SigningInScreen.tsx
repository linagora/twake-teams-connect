import type { ReactElement } from 'react';

import { CircularProgress, Container, Typography } from '@linagora/twake-mui';

import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { useMessages } from '@/ui/i18n/use-messages';

// What the person sees while the browser goes to the SSO and comes back.
export function SigningInScreen(): ReactElement {
	const { t } = useMessages();
	useDocumentTitle(t('signIn.page'));
	return (
		<Container component="main" className="u-pv-3 u-ta-center">
			<div role="status" data-testid="signing-in">
				<CircularProgress aria-hidden="true" />
				<Typography>{t('signIn.inProgress')}</Typography>
			</div>
		</Container>
	);
}
