// The settings the platform writes at /console/env.js (src/platform/console/pages.ts), which the
// console reads from `window` before it starts.
declare global {
	interface Window {
		SSO_BASE_URL?: string;
		SSO_CLIENT_ID?: string;
		SSO_SCOPE?: string;
		SSO_REDIRECT_URI?: string;
		SSO_POST_LOGOUT_REDIRECT?: string;
	}
}

export {};
