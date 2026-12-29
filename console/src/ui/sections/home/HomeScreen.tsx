import type { MouseEvent, ReactElement } from 'react';
import { Link as RouterLink, Navigate } from 'react-router';

import { Link, List, ListItem, Typography } from '@linagora/twake-mui';

import { computeDisplayName, findOnlyOrganization, hasRole } from '@/domain/person';
import { useAnalytics } from '@/ui/analytics-context';
import { readInputKind } from '@/ui/hooks/input-kind';
import { useDocumentTitle } from '@/ui/hooks/use-document-title';
import { usePageView } from '@/ui/hooks/use-page-view';
import { useMessages } from '@/ui/i18n/use-messages';
import { makeOrganizationPath } from '@/ui/organization/paths';
import { useLoadedPerson } from '@/ui/person/queries';
import { useRoleLabels } from '@/ui/person/use-role-labels';
import { CredentialsPanel } from '@/ui/sections/home/CredentialsPanel';

export function HomeScreen(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const person = useLoadedPerson();
	const roles = useRoleLabels(person);
	useDocumentTitle(t('home.navigation'));
	usePageView('home');
	const only = findOnlyOrganization(person);
	// A person who administers one organization alone has no choice to make.
	if (only !== null) return <Navigate to={makeOrganizationPath(only.id)} replace />;
	const handleOrganizationClick = (event: MouseEvent<HTMLAnchorElement>): void => {
		analytics.track({ name: 'organization_opened', input: readInputKind(event) });
	};
	return (
		<>
			<Typography component="h1" variant="h4" data-testid="home-title">
				{t('home.title', { name: computeDisplayName(person) })}
			</Typography>
			<Typography data-testid="home-role">{t('home.role', { role: roles })}</Typography>
			<Typography className="u-mb-1-half">{t('home.intro')}</Typography>
			{hasRole(person, 'platform-admin') ? (
				// A panel takes the height of the block it is in, which here is its own.
				<div>
					<CredentialsPanel />
				</div>
			) : null}
			{person.organizations.length === 0 ? null : (
				<>
					<Typography component="h2" variant="h6" className="u-mt-1-half" id="home-organizations">
						{t('home.organizations')}
					</Typography>
					<List aria-labelledby="home-organizations" data-testid="home-organizations">
						{person.organizations.map((organization) => (
							<ListItem key={organization.id}>
								<Link
									component={RouterLink}
									to={makeOrganizationPath(organization.id)}
									onClick={handleOrganizationClick}
									data-testid={`home-organization-${organization.id}`}
								>
									{organization.name}
								</Link>
							</ListItem>
						))}
					</List>
				</>
			)}
		</>
	);
}
