import type { SetupStep } from '../schema.js';

// The Entra roles that a step of a tenant setup may ask of the tenant admin's account, by the names of
// Microsoft's page of built-in roles: the ones the guide names for each step, which a page names to a tenant
// admin when Microsoft refuses the step, as it does when the account lacks one of them.
export const ENTRA_ROLES = [
	'Cloud Application Administrator',
	'Application Administrator',
	'Privileged Role Administrator',
	'User Administrator',
	'Privileged Authentication Administrator',
	'Guest Inviter'
] as const;
export type EntraRole = (typeof ENTRA_ROLES)[number];

// The roles that Microsoft documents for each step, any one of which lets an account make it: creating,
// updating and deleting an enterprise application takes a Cloud Application Administrator or an Application
// Administrator; the tenant-wide grant of delegated permissions takes a Privileged Role Administrator, or,
// where they are all delegated, one of those two; assigning an account to an app takes one of those two or
// a User Administrator; inviting a guest account, where the tenant lets only users of specific admin roles
// invite, takes a Guest Inviter or a User Administrator. A Global Administrator holds the rights of every
// role, and the page says so. Sources: Grant tenant-wide admin consent to an application, Configure
// enterprise application properties, Manage users and groups assignment to an application, Add and manage
// B2B collaboration users in the Microsoft Entra admin center, and Configure external collaboration
// settings for B2B, each read on 2026-12-24 or 2026-12-25 (docs/admin-guide, the tables of roles); and
// deleting a guest account takes a User Administrator or a Privileged Authentication Administrator (Delete a
// user, updated 2025-07-23, read 2026-12-25).
const STEP_ROLES: Readonly<Record<SetupStep, readonly EntraRole[]>> = {
	application: ['Cloud Application Administrator', 'Application Administrator'],
	grant: [
		'Privileged Role Administrator',
		'Cloud Application Administrator',
		'Application Administrator'
	],
	invitation: ['Guest Inviter', 'User Administrator'],
	assignment: [
		'Cloud Application Administrator',
		'Application Administrator',
		'User Administrator'
	],
	deletion: ['User Administrator', 'Privileged Authentication Administrator'],
	requirement: ['Cloud Application Administrator', 'Application Administrator'],
	cleanup: ['Cloud Application Administrator', 'Application Administrator']
};

// The roles that Microsoft documents for a step that was left, from the reason it was left for: Microsoft's
// refusal of a call, which is the refusal of the account's rights where the tenant's settings name no other
// cause, and a refusal of the invitations that the guest invite settings cause, which a Guest Inviter or a
// User Administrator is not subject to. The platform knows the refusal and the step, not whether the account
// lacks the role: a tenant's setting may refuse an account that holds it, so that a page names these roles
// and does not say that one is lacking. A step left for another reason, such as Microsoft not answering, or
// a person's address, is not one that a role mends.
export function findRolesToMend(step: SetupStep, reason: string): readonly EntraRole[] {
	if (reason === 'refused') return STEP_ROLES[step];
	if (reason === 'guest invite settings') return STEP_ROLES.invitation;
	return [];
}
