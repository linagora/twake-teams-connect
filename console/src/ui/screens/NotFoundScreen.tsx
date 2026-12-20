import type { ReactElement } from 'react';
import { Link } from 'react-router';

import { Typography } from '@linagora/twake-mui';

import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';

// A path the console has no page for, inside its layout.
export function NotFoundScreen(): ReactElement {
	const { t } = useMessages();
	useDocumentTitle(t('notFound.page'));
	usePageView('not_found');
	return (
		<>
			<Typography component="h1" variant="h4" data-testid="not-found-title">
				{t('notFound.title')}
			</Typography>
			<Typography>{t('notFound.message')}</Typography>
			<Link to="/" data-testid="not-found-back">
				{t('notFound.back')}
			</Link>
		</>
	);
}
