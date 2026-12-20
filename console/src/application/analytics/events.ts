// How the person acted: with a pointer, the keyboard or a touch.
export type InputKind = 'pointer' | 'keyboard' | 'touch';

// The console's screens, as the router names them: never a resolved URL. A section's view is its
// `id`, which joins here.
export type ViewName =
	| 'home'
	| 'organizations'
	| 'organization'
	| 'organization_forbidden'
	| 'trace'
	| 'no_role'
	| 'not_found'
	| 'unavailable'
	| 'session_ended'
	| 'sign_in_failed';

// What an action that calls a server failed at: the platform's, or the SSO's.
export type FailureCode = 'platform' | 'sso';

// Why a creation of a bridge did not end in a bridge made: the platform refused the values or the
// organization, or stopped at the homeserver's check, at the control plane or at a step of its own,
// or did not answer.
export type CreationFailureCode = 'refused' | 'homeserver' | 'control_plane' | 'step' | FailureCode;

// What the console reports of what its people do, and nothing else: the action and how it ended,
// never a name, an address or an id of a person, an organization or a tenant.
export type AnalyticsEvent =
	| { readonly name: 'sign_out_clicked'; readonly input: InputKind }
	| { readonly name: 'sign_out_failed'; readonly code: FailureCode }
	| { readonly name: 'sign_in_retried'; readonly input: InputKind }
	| { readonly name: 'platform_retried'; readonly input: InputKind }
	| { readonly name: 'section_opened'; readonly section: ViewName; readonly input: InputKind }
	| { readonly name: 'skip_link_used'; readonly input: InputKind }
	| { readonly name: 'organizations_refreshed'; readonly input: InputKind }
	| { readonly name: 'bridge_creation_opened'; readonly input: InputKind }
	| { readonly name: 'bridge_creation_cancelled'; readonly input: InputKind }
	| { readonly name: 'bridge_creation_closed'; readonly input: InputKind }
	| { readonly name: 'bridge_creation_submitted'; readonly input: InputKind }
	| { readonly name: 'bridge_creation_succeeded' }
	| { readonly name: 'bridge_creation_failed'; readonly code: CreationFailureCode }
	| { readonly name: 'organization_opened'; readonly input: InputKind }
	| { readonly name: 'home_opened'; readonly input: InputKind }
	| { readonly name: 'trace_refreshed'; readonly input: InputKind }
	| { readonly name: 'trace_filter_applied'; readonly input: InputKind }
	| { readonly name: 'trace_filter_cleared'; readonly input: InputKind }
	| { readonly name: 'trace_older_requested'; readonly input: InputKind }
	| { readonly name: 'trace_older_succeeded' }
	| { readonly name: 'trace_older_failed'; readonly code: FailureCode };
