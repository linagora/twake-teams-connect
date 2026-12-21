import type { ConnectionRole } from '@/domain/tenants';

// How the person acted: with a pointer, the keyboard or a touch.
export type InputKind = 'pointer' | 'keyboard' | 'touch';

// The console's screens, as the router names them: never a resolved URL. A section's view is its
// `id`, which joins here.
export type ViewName =
	| 'home'
	| 'organizations'
	| 'organization'
	| 'allowlist'
	| 'tenants'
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

// Whether an entry of the allowlist is added or changed.
export type EntryMode = 'add' | 'edit';

// Which values of an entry the console found wrong before asking the platform: the address, the
// tenants, or both.
export type EntryProblemKind = 'address' | 'tenants' | 'both';

// Why a change of an entry did not end in the bridge running with it: the bridge or the platform
// refused it, the bridge did not run, the directory did not answer, the bridge did not start
// again, or the platform did not answer.
export type EntryFailureCode = 'refused' | 'not_running' | 'directory' | 'step' | FailureCode;

// Why a change of the tenants did not end in a change made: the platform refused what was asked, or
// stopped at a step of its own, or did not answer.
export type TenantChangeFailureCode = 'refused' | 'step' | FailureCode;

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
	| { readonly name: 'allowlist_refreshed'; readonly input: InputKind }
	| { readonly name: 'allowlist_add_opened'; readonly input: InputKind }
	| { readonly name: 'allowlist_add_cancelled'; readonly input: InputKind }
	| { readonly name: 'allowlist_outcome_closed'; readonly input: InputKind }
	| { readonly name: 'allowlist_person_search_submitted'; readonly input: InputKind }
	// The pause in the typing starts it, so that no pointer, key or touch asks for it.
	| { readonly name: 'allowlist_person_search_started' }
	| { readonly name: 'allowlist_person_search_rejected'; readonly input: InputKind }
	| { readonly name: 'allowlist_person_search_failed'; readonly code: FailureCode | 'directory' }
	| { readonly name: 'allowlist_person_more_requested'; readonly input: InputKind }
	| { readonly name: 'allowlist_person_picked'; readonly input: InputKind }
	| { readonly name: 'allowlist_person_search_reopened'; readonly input: InputKind }
	| { readonly name: 'allowlist_edit_opened'; readonly input: InputKind }
	| { readonly name: 'allowlist_edit_cancelled'; readonly input: InputKind }
	| { readonly name: 'allowlist_removal_opened'; readonly input: InputKind }
	| { readonly name: 'allowlist_removal_cancelled'; readonly input: InputKind }
	| {
			readonly name: 'allowlist_entry_tenant_toggled';
			readonly mode: EntryMode;
			readonly isChecked: boolean;
			readonly input: InputKind;
	  }
	| {
			readonly name: 'allowlist_entry_save_rejected';
			readonly mode: EntryMode;
			readonly problem: EntryProblemKind;
			readonly input: InputKind;
	  }
	| {
			readonly name: 'allowlist_entry_save_submitted';
			readonly mode: EntryMode;
			readonly input: InputKind;
	  }
	| {
			readonly name: 'allowlist_entry_save_succeeded';
			readonly mode: EntryMode;
			// False when the entry was as asked already, so that the bridge started nothing again.
			readonly hasChanged: boolean;
	  }
	| {
			readonly name: 'allowlist_entry_save_failed';
			readonly mode: EntryMode;
			readonly code: EntryFailureCode;
	  }
	| { readonly name: 'allowlist_entry_removal_submitted'; readonly input: InputKind }
	| { readonly name: 'allowlist_entry_removal_succeeded'; readonly hasChanged: boolean }
	| { readonly name: 'allowlist_entry_removal_failed'; readonly code: EntryFailureCode }
	| { readonly name: 'organization_opened'; readonly input: InputKind }
	| { readonly name: 'home_opened'; readonly input: InputKind }
	| { readonly name: 'trace_refreshed'; readonly input: InputKind }
	| { readonly name: 'trace_filter_applied'; readonly input: InputKind }
	| { readonly name: 'trace_filter_cleared'; readonly input: InputKind }
	| { readonly name: 'trace_older_requested'; readonly input: InputKind }
	| { readonly name: 'trace_older_succeeded' }
	| { readonly name: 'trace_older_failed'; readonly code: FailureCode }
	| { readonly name: 'tenants_refreshed'; readonly input: InputKind }
	| {
			readonly name: 'connection_url_ask_submitted';
			readonly role: ConnectionRole;
			readonly input: InputKind;
	  }
	| { readonly name: 'connection_url_ask_succeeded'; readonly role: ConnectionRole }
	| { readonly name: 'connection_url_ask_failed'; readonly code: TenantChangeFailureCode }
	| { readonly name: 'connection_url_copied'; readonly input: InputKind }
	| { readonly name: 'connection_url_copy_failed' }
	| { readonly name: 'connection_url_hidden'; readonly input: InputKind }
	| { readonly name: 'connection_url_revoke_submitted'; readonly input: InputKind }
	| { readonly name: 'connection_url_revoke_succeeded' }
	| { readonly name: 'connection_url_revoke_failed'; readonly code: TenantChangeFailureCode }
	| { readonly name: 'tenant_correction_opened'; readonly input: InputKind }
	| { readonly name: 'tenant_correction_cancelled'; readonly input: InputKind }
	| { readonly name: 'tenant_correction_submitted'; readonly input: InputKind }
	| { readonly name: 'tenant_correction_succeeded' }
	| { readonly name: 'tenant_correction_failed'; readonly code: TenantChangeFailureCode }
	| {
			readonly name: 'tenant_disconnection_opened';
			readonly role: ConnectionRole;
			readonly input: InputKind;
	  }
	| { readonly name: 'tenant_disconnection_cancelled'; readonly input: InputKind }
	| {
			readonly name: 'tenant_disconnection_submitted';
			readonly role: ConnectionRole;
			readonly input: InputKind;
	  }
	| { readonly name: 'tenant_disconnection_succeeded'; readonly role: ConnectionRole }
	| { readonly name: 'tenant_disconnection_failed'; readonly code: TenantChangeFailureCode };
