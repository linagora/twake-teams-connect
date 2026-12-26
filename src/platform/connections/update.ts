import { listTenants, type Tenant } from '../../config.js';
import type { DatabaseHandle } from '../../infra/db.js';
import type { BridgeRow } from '../bridges/store.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { recordChange, type TraceDeps } from '../trace/recording.js';
import { readAuthor } from '../trace/store.js';
import { hashToken } from '../../infra/crypto.js';
import {
	findPeopleWaiting,
	listAccountsLeft,
	listGuestsToOffer,
	listRecordedAccounts,
	type PersonOfTenant,
	type RecordedAccount
} from './changes.js';
import { OPTIONAL_CONSENTS, type OptionalConsent } from './optional-consents.js';
import { listUpdateScopes, type OnboardingScope, type UpdateNeeds } from './setup-microsoft.js';
import { findSetupRecord, type SetupProgress } from './setups.js';
import type { ConnectionRow } from './store.js';

// What the session of an update URL does, as the bridge and the setups are now: the tenant it is for, the
// people waiting in it, and the permissions that it asks for, which are the ones that its changes need
// and no more.
export interface UpdatePlan {
	readonly tenant: Tenant;
	// The people whom the allowlist names for the tenant and whose account no setup recorded assigned.
	readonly people: readonly PersonOfTenant[];
	// The accounts that left and still hold the assignment: no entry of the allowlist names their address
	// for the tenant any more. The session removes their assignments, as it finds them after the people
	// waiting are assigned, which is not this list's, read before.
	readonly departures: readonly RecordedAccount[];
	// The guest accounts that a setup made for people who left, which the tenant admin may have the session
	// delete by ticking the box: what the page lists beside it, and nothing else is deleted.
	readonly guests: readonly RecordedAccount[];
	// What the changes need of the sign-in, but for what the boxes ask for: the deletion, and the optional
	// permissions.
	readonly needs: Omit<UpdateNeeds, 'deletesGuests' | 'givesConsents'>;
	// The optional permissions that the grant held when the last session that read it did, and those that
	// the page offers, which are the others: a box is offered until a session found its permission in the
	// grant.
	readonly consentsGiven: readonly OptionalConsent[];
	readonly consentsOffered: readonly OptionalConsent[];
	// The steps that the last session left, which the page of this plan's session compares with its own.
	readonly leftBefore: SetupProgress['left'];
	// Whether the tenant still lacks the grant of the LINAGORA app's permissions: a session that left that
	// step, or that no record tells the steps of, did not make it. The tenant admin's session then asks for
	// the permission to grant, which a tenant whose grant stands is not asked for.
	readonly needsGrant: boolean;
	readonly scopes: readonly OnboardingScope[];
}

export type UpdateRead =
	| { readonly kind: 'plan'; readonly plan: UpdatePlan }
	// The tenant is not the bridge's any more, or no session set it up any more, which a connection
	// by hand clears: nothing says what its session would apply.
	| { readonly kind: 'not connected' };

// The use of an update URL, recorded once its session starts, under the author of its ask, with the tenant
// it was for and the URL it consumed. The session's own end is the `tenant.setup` record that follows.
export async function recordUpdateUse(
	deps: TraceDeps,
	bridge: BridgeRow,
	connection: ConnectionRow,
	tenantId: string
): Promise<void> {
	await recordChange(deps, readAuthor(connection), {
		action: 'connection.use',
		organizationId: bridge.organizationId,
		targets: [
			{ kind: 'bridge', id: bridge.id, change: null },
			{ kind: 'tenant', id: tenantId, change: null },
			{ kind: 'connection', id: connection.id, change: 'removed' }
		],
		outcome: 'done'
	});
}

// Reads what an update URL's session would do for its tenant.
export async function readUpdate(
	database: DatabaseHandle,
	bridge: BridgeRow,
	connection: Pick<ConnectionRow, 'forTenantId' | 'role'>
): Promise<UpdateRead> {
	const tenantId = connection.forTenantId;
	if (tenantId === null) return { kind: 'not connected' };
	const tenant = listTenants(normalizeTenants(bridge.tenants)).find(
		({ id }) => id.toLowerCase() === tenantId.toLowerCase()
	);
	if (tenant === undefined) return { kind: 'not connected' };
	const record = await findSetupRecord(database, { bridgeId: bridge.id, tenantId });
	if (record === null) return { kind: 'not connected' };
	const people = await findPeopleWaiting(database, bridge, tenantId);
	const accounts = await listRecordedAccounts(database, bridge.id);
	const departures = listAccountsLeft(bridge, tenantId, accounts).filter(
		({ isAssigned }) => isAssigned
	);
	// A home tenant's accounts are its members', which no setup made: nothing is offered for deletion there.
	const guests = connection.role === 'partner' ? listGuestsToOffer(bridge, tenantId, accounts) : [];
	const needsGrant = record.state !== 'done' && record.done?.includes('grant') !== true;
	const needs = { role: connection.role, needsGrant, hasPeopleWaiting: people.length > 0 };
	return {
		kind: 'plan',
		plan: {
			tenant,
			people,
			departures,
			guests,
			needsGrant,
			needs,
			consentsGiven: record.optionalConsents,
			consentsOffered: OPTIONAL_CONSENTS.filter((word) => !record.optionalConsents.includes(word)),
			leftBefore: record.left,
			scopes: listUpdateScopes({ ...needs, deletesGuests: false, givesConsents: false })
		}
	};
}

// What the box of the deletion sends back with the tick, to say which list the tenant admin saw: a digest of
// the accounts that the page listed, in a fixed order, which the server checks against the accounts it finds
// itself when the tick arrives. The page does not carry the accounts, which an organization that leaves a
// partner may number in hundreds, and the server believes none that a browser sends.
export function makeGuestsDigest(guests: readonly Pick<RecordedAccount, 'accountId'>[]): string {
	return hashToken(
		guests
			.map(({ accountId }) => accountId)
			.sort()
			.join('\n')
	);
}
