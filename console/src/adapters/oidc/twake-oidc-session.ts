import {
	completeLogin,
	configureAuth,
	logOut,
	onSessionEndedElsewhere,
	readAuthConfig,
	startLogin,
	type SsoSettings
} from '@linagora/twake-oidc';

import type { AuthSession, SessionRestoration } from '@/application/ports/auth-session';

// The sign-in of Twake's applications, shared as @linagora/twake-oidc: authorization code with PKCE
// through openid-client, the tokens in memory only. The console is never framed, so the shared
// package's sign-in through a hidden frame stays unused: a page that starts without tokens goes to
// the SSO, which sends it back at once while the SSO session lasts.
//
// The settings are those the platform writes at /console/env.js. The console's pages, under
// `consolePath`, are where its sign-in comes back to and leaves for.
export function makeTwakeOidcSession(
	settings: SsoSettings,
	apiUrl: string,
	consolePath: string
): AuthSession {
	const homePath = `${consolePath}/`;
	// A path the console serves: where the person was before the SSO, or the console's home.
	const toConsolePath = (path: string): string =>
		path === consolePath || path.startsWith(homePath) ? path : homePath;
	const config = readAuthConfig(settings, apiUrl);
	configureAuth(config);
	const callbackPath = new URL(config.redirectUri, window.location.href).pathname;

	return {
		restore: async (): Promise<SessionRestoration> => {
			const onCallback = window.location.pathname === callbackPath;
			try {
				if (onCallback) {
					const login = await completeLogin();
					if (login !== null) {
						window.history.replaceState(null, '', toConsolePath(login.returnTo));
						return { kind: 'signed-in' };
					}
				}
				await startLogin();
				return { kind: 'redirecting' };
			} catch {
				// A callback page keeps a spent code and state: the person starts again from the console's home.
				if (onCallback) window.history.replaceState(null, '', homePath);
				return { kind: 'failed' };
			}
		},
		signOut: () => logOut(),
		onEndedElsewhere: (callback) => onSessionEndedElsewhere(callback)
	};
}
