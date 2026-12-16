import type { AdapterResult } from '../../product/port.js';

// The check a Teams single sign-on token failed: its signature by Microsoft's keys, its form, its
// issuer (a v2.0 token of the home tenant), its audience (the Teams app's Microsoft Entra app), its
// lifetime, its tenant, the Teams user it names, or the scope the tab asks for.
export type TeamsTokenCheck =
	'signature' | 'form' | 'issuer' | 'audience' | 'lifetime' | 'tenant' | 'user' | 'scope';

// The Teams user a single sign-on token names, by their object id; or the check it failed, which
// the logs name and the answer does not; or TRANSIENT when Microsoft's signing keys could not be
// read.
export type TeamsTokenVerdict =
	| { readonly ok: true; readonly teamsUserId: string }
	| { readonly ok: false; readonly failure: 'REFUSED'; readonly check: TeamsTokenCheck }
	| { readonly ok: false; readonly failure: 'TRANSIENT' };

// The notification service's product port, beside the bridge's TeamsAdapter: Microsoft, as the
// Teams app's Microsoft Entra app reaches it with app-only tokens of the home tenant.
export interface TeamsAppAdapter {
	// Whether Microsoft gives the Teams app an app-only token, which every activity notification
	// needs: readiness depends on it. CREDENTIALS_REJECTED when Microsoft rejects the app's own
	// credentials, which only the bridge admin mends.
	checkHealth(): Promise<AdapterResult<null>>;
	// The Teams user a single sign-on token of the Twake Chat tab names, once Microsoft's keys
	// prove it.
	verifyTeamsToken(token: string): Promise<TeamsTokenVerdict>;
}

// What the logs name a call to Microsoft after: an operation of the port, or the request of the
// app-only token, which serves them all.
export type TeamsAppOperation = keyof TeamsAppAdapter | 'fetchAppToken' | 'fetchSigningKeys';
