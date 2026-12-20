import { useEffect, type ReactElement } from 'react';
import { Outlet } from 'react-router';

import type { InputKind } from '@/application/analytics/events';
import { ConsoleApiError } from '@/application/ports/console-api';
import { useAnalytics } from '@/ui/analytics-context';
import { useMessages } from '@/ui/i18n/use-messages';
import { OrganizationNotice } from '@/ui/organization/OrganizationNotice';
import { useOrganization, useOrganizationId } from '@/ui/organization/queries';
import { usePerson } from '@/ui/person/queries';
import { SectionLoading } from '@/ui/screens/SectionLoading';

// The door of an organization's sections: it reads the organization the address names before any
// of them shows, and says why not when the platform does not let the person in, or does not know
// the organization, or does not answer.
export function OrganizationGate(): ReactElement {
	const { t } = useMessages();
	const analytics = useAnalytics();
	const organizationId = useOrganizationId();
	const organization = useOrganization(organizationId);
	// A token the platform no longer takes ends the console's session: the root asks who the person
	// is again, and shows the page that says so, in place of this one, which offers to try again
	// meanwhile.
	const { refetch: refetchPerson } = usePerson();
	const { error } = organization;
	const isRefused = error instanceof ConsoleApiError && error.isRefusal();
	useEffect(() => {
		if (isRefused) void refetchPerson();
	}, [isRefused, refetchPerson]);

	if (organization.isPending) return <SectionLoading />;
	if (error instanceof ConsoleApiError && error.isForbidden()) {
		return (
			<OrganizationNotice
				view="organization_forbidden"
				windowTitle={t('organization.forbidden.page')}
				title={t('organization.forbidden.title')}
				message={t('organization.forbidden.message')}
				titleTestId="organization-forbidden-title"
			/>
		);
	}
	if (error instanceof ConsoleApiError && error.isNotFound()) {
		return (
			<OrganizationNotice
				view="not_found"
				windowTitle={t('organization.unknown.page')}
				title={t('organization.unknown.title')}
				message={t('organization.unknown.message')}
				titleTestId="organization-unknown-title"
			/>
		);
	}
	if (organization.isError) {
		const handleRetry = (input: InputKind): void => {
			analytics.track({ name: 'platform_retried', input });
			void organization.refetch();
		};
		return (
			<OrganizationNotice
				view="unavailable"
				windowTitle={t('unavailable.page')}
				title={t('unavailable.title')}
				message={t('unavailable.message')}
				titleTestId="organization-unavailable-title"
				retry={{ label: t('common.retry'), testId: 'retry-organization', onRetry: handleRetry }}
			/>
		);
	}
	return <Outlet />;
}
