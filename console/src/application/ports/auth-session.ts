// How a sign-in ends when the console starts.
export type SessionRestoration =
	// The browser holds the person's tokens.
	| { readonly kind: 'signed-in' }
	// The browser is on its way to the SSO, which sends it back.
	| { readonly kind: 'redirecting' }
	// The SSO refused, or could not be reached.
	| { readonly kind: 'failed' };

// The person's session with Twake's SSO, which keeps its tokens in the browser's memory only.
export interface AuthSession {
	// Finishes the sign-in the SSO's answer comes back to, or sends the browser to the SSO.
	restore(): Promise<SessionRestoration>;
	// Ends the session here, in the other tabs and at the SSO.
	signOut(): Promise<void>;
	// Calls back when another tab of the console signs out; the result stops it.
	onEndedElsewhere(callback: () => void): () => void;
}
