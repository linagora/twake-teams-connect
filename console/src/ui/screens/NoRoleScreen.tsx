import type { ReactElement } from 'react';

import { Typography } from '@linagora/twake-mui';

import type { Person } from '@/domain/person';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';

export interface NoRoleScreenProps {
	readonly person: Person;
}

// The page for a person the SSO vouches for who has no role: the console is for the organizations'
// admins.
export function NoRoleScreen({ person }: NoRoleScreenProps): ReactElement {
	const { t } = useMessages();
	useDocumentTitle(t('noRole.page'));
	usePageView('no_role');
	return (
		<>
			<Typography component="h1" variant="h4" data-testid="no-role-title">
				{t('noRole.title')}
			</Typography>
			<Typography data-testid="no-role-message">
				{t('noRole.message', { email: person.email })}
			</Typography>
		</>
	);
}
