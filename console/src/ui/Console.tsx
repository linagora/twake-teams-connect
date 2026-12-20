import { useQueryClient } from '@tanstack/react-query';
import { use, useEffect, useState, type ReactElement } from 'react';
import { createBrowserRouter, type DataRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';

import type { InputKind } from '@/application/analytics/events';
import type { SessionRestoration } from '@/application/ports/auth-session';
import { makeRoutes } from '@/ui/routes';
import { SignInFailedScreen } from '@/ui/screens/SignInFailedScreen';
import { SigningInScreen } from '@/ui/screens/SigningInScreen';
import { SignInAgainContext } from '@/ui/sign-in-context';
import { useUseCases } from '@/ui/use-cases-context';

export interface ConsoleProps {
	// How the sign-in ended, which the console started before it rendered anything.
	readonly restoration: Promise<SessionRestoration>;
	// Where the platform serves the console, which its routes start from.
	readonly basename: string;
}

export function Console({ restoration, basename }: ConsoleProps): ReactElement {
	const useCases = useUseCases();
	const queryClient = useQueryClient();
	const [pending, setPending] = useState(restoration);
	const outcome = use(pending);

	// A session that ends in another tab ends here too: the console goes back to the SSO.
	useEffect(
		() =>
			useCases.watchSessionEnd(() => {
				queryClient.clear();
				setPending(useCases.restoreSession());
			}),
		[useCases, queryClient]
	);
	const signInAgain = (input: InputKind): void => {
		queryClient.clear();
		setPending(useCases.retrySignIn(input));
	};

	if (outcome.kind === 'redirecting') return <SigningInScreen />;
	if (outcome.kind === 'failed') return <SignInFailedScreen onRetry={signInAgain} />;
	return (
		<SignInAgainContext.Provider value={signInAgain}>
			<SignedInConsole basename={basename} />
		</SignInAgainContext.Provider>
	);
}

// The routes start where the sign-in left the address bar.
function SignedInConsole({ basename }: { readonly basename: string }): ReactElement {
	const [router] = useState<DataRouter>(() => createBrowserRouter(makeRoutes(), { basename }));
	return <RouterProvider router={router} />;
}
