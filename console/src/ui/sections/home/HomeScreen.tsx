import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import { computeDisplayName } from '@/domain/person';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { useLoadedPerson } from '@/ui/person/queries';
import { useRoleLabels } from '@/ui/person/use-role-labels';

export function HomeScreen(): ReactElement {
	const { t } = useMessages();
	const person = useLoadedPerson();
	const roles = useRoleLabels(person);
	useDocumentTitle(t('home.navigation'));
	usePageView('home');
	return (
		<>
			<Typography component="h1" variant="h4" data-testid="home-title">
				{t('home.title', { name: computeDisplayName(person) })}
			</Typography>
			<Typography data-testid="home-role">{t('home.role', { role: roles })}</Typography>
			<Typography>{t('home.intro')}</Typography>
		</>
	);
}
