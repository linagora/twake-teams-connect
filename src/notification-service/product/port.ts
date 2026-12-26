import type { AdapterResult, TeamsUser } from '../../product/port.js';
import type { ActivityType } from './activity-types.js';

// The check a Teams single sign-on token failed: its signature by Microsoft's keys, its form, its
// issuer (a v2.0 token of a home tenant that the tenant registry holds), its audience (the Teams
// app's Microsoft Entra app), its lifetime, the tenant it names, the Teams user it names, or the
// scope the tab asks for.
export type TeamsTokenCheck =
	'signature' | 'form' | 'issuer' | 'audience' | 'lifetime' | 'tenant' | 'user' | 'scope';

// The Teams user a single sign-on token names, of whichever tenant; or the check it failed, which
// the logs name and the answer does not; or TRANSIENT when Microsoft's signing keys could not be
// read.
export type TeamsTokenVerdict =
	| { readonly ok: true; readonly teamsUser: TeamsUser }
	| { readonly ok: false; readonly failure: 'REFUSED'; readonly check: TeamsTokenCheck }
	| { readonly ok: false; readonly failure: 'TRANSIENT' };

// An activity notification as Graph's sendActivityNotification takes it (spec #188): a text topic
// whose link opens the Twake Chat tab; a type that the Teams app declares, whose text Teams shows in
// the language of the Teams colleague with the values of its parameters (spec #495); the preview;
// and its chain, whose next notification overrides it.
export interface ActivityNotificationRequest {
	readonly topic: { readonly source: 'text'; readonly value: string; readonly webUrl: string };
	readonly activityType: ActivityType;
	readonly previewText: { readonly content: string };
	readonly templateParameters: readonly { readonly name: string; readonly value: string }[];
	readonly chainId: number;
}

// The notification service's product port, beside the bridge's TeamsAdapter: Microsoft, as the
// Teams app's Microsoft Entra app reaches it with app-only tokens, one per home tenant.
export interface TeamsAppAdapter {
	// Whether Microsoft gives the Teams app an app-only token in the tenant that registers it:
	// readiness depends on it. CREDENTIALS_REJECTED when Microsoft rejects the app's own credentials,
	// which stops every activity notification, and which only the bridge admin mends.
	checkHealth(): Promise<AdapterResult<null>>;
	// The Teams user a single sign-on token of the Twake Chat tab names, once Microsoft's keys
	// prove it for the tenant it names. The caller checks that it serves this tenant.
	verifyTeamsToken(token: string): Promise<TeamsTokenVerdict>;
	// Sends the Teams user an activity notification, with the app-only token of their home tenant.
	// UNSUPPORTED when the Teams app is not installed for the Teams user, or has no presence in their
	// home tenant, which only the tenant admin mends, and when Microsoft does not know them, which
	// Graph answers alike to the app's resource-specific permission; NOT_FOUND when Graph answers
	// 404, read as a Teams user Microsoft no longer knows.
	sendActivityNotification(
		recipient: TeamsUser,
		request: ActivityNotificationRequest
	): Promise<AdapterResult<null>>;
}

// What the logs name a call to Microsoft after: an operation of the port, or the request of the
// app-only token, which serves them all.
export type TeamsAppOperation = keyof TeamsAppAdapter | 'fetchAppToken' | 'fetchSigningKeys';
