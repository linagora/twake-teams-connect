import type { ReactElement } from 'react';
import { Outlet } from 'react-router';

import type { InputKind } from '@/application/analytics/events';
import { ConsoleApiError } from '@/application/ports/console-api';
import { isTurnedAway } from '@/domain/person';
import { useAnalytics } from '@/ui/analytics-context';
import { ConsoleLayout } from '@/ui/layout/ConsoleLayout';
import { usePerson } from '@/ui/person/queries';
import { LoadingScreen } from '@/ui/screens/LoadingScreen';
import { NoRoleScreen } from '@/ui/screens/NoRoleScreen';
import { PlatformUnavailableScreen } from '@/ui/screens/PlatformUnavailableScreen';
import { SessionEndedScreen } from '@/ui/screens/SessionEndedScreen';
import { getSectionsFor } from '@/ui/sections/registry';
import { useSignInAgain } from '@/ui/sign-in-context';

// The root of the console's routes: it asks the platform who the person is, and gives the person
// their sections, or the page for people without a role, or the one that says why not.
export function ConsoleRoot(): ReactElement {
	const personQuery = usePerson();
	const analytics = useAnalytics();
	const signInAgain = useSignInAgain();
	const handleRetry = (input: InputKind): void => {
		analytics.track({ name: 'platform_retried', input });
		void personQuery.refetch();
	};
	if (personQuery.isPending) return <LoadingScreen />;
	if (personQuery.isError) {
		if (personQuery.error instanceof ConsoleApiError && personQuery.error.isRefusal()) {
			return <SessionEndedScreen onSignInAgain={signInAgain} />;
		}
		return <PlatformUnavailableScreen onRetry={handleRetry} />;
	}
	const person = personQuery.data;
	if (isTurnedAway(person)) {
		return (
			<ConsoleLayout person={person} sections={[]}>
				<NoRoleScreen person={person} />
			</ConsoleLayout>
		);
	}
	return (
		<ConsoleLayout person={person} sections={getSectionsFor(person)}>
			<Outlet />
		</ConsoleLayout>
	);
}
