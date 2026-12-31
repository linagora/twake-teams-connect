import { makeRandomToken } from '../../infra/crypto.js';
import { makeUrlUnder } from '../../infra/url.js';
import { findAgreement } from '../agreement/store.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findBridge, type BridgeRow } from '../bridges/store.js';
import { hasHomeTenant, normalizeTenants } from '../bridges/tenants.js';
import { WAITING_FOR_HOME_TENANT, type ConnectionRole, type ExpectedPerson } from '../schema.js';
import type { TraceAuthor } from '../trace/store.js';
import { checkAskedPeople, type AskedPerson, type PersonIssue } from './people.js';
import { readTenantSetups } from './setups.js';
import { saveConnection, type ConnectionRow } from './store.js';

// A connection URL is the public address's `connect` path, then its token.
export function makeConnectionUrl(publicUrl: string, token: string): string {
	return makeUrlUnder(publicUrl, `connect/${token}`).toString();
}

// How many connection URLs a bridge may have that nobody used yet, which the people of an organization
// ask for. A tenant admin takes a few, and each asked beyond is one that nobody will open: a person who
// asks again and again would fill the table, and the list that the console reads. A revocation, a use or
// an expiry makes room. The count is read before the ask, so that asks that come together can pass it
// together, once.
export const MOST_PENDING_CONNECTIONS = 100;

// A connection URL is for a bridge that runs, or that waits for its home tenant, which its home
// tenant's connection makes start.
export function isConnectable(bridge: BridgeRow): boolean {
	return bridge.state === 'running' || bridge.state === WAITING_FOR_HOME_TENANT;
}

// A bridge takes one home tenant: a URL for it is for a bridge that has none.
export function findRoleRefusal(
	bridge: BridgeRow,
	role: ConnectionRole
): 'home tenant exists' | null {
	return role === 'home' && hasHomeTenant(bridge.tenants) ? 'home tenant exists' : null;
}

// What a URL is asked for: a connection URL, for the role that a tenant takes in the bridge and the
// people whom it gives access to as it connects, none where the ask chooses nobody, or an update URL, for
// a tenant that the bridge holds already.
export type ConnectionRequest =
	| {
			readonly kind: 'connect';
			readonly role: ConnectionRole;
			readonly people: readonly AskedPerson[];
	  }
	| { readonly kind: 'update'; readonly tenantId: string };

// The role of the tenant of the bridge that this id names, or null where the bridge holds none.
function findHeldRole(bridge: BridgeRow, tenantId: string): ConnectionRole | null {
	const { home, partners } = normalizeTenants(bridge.tenants);
	const wanted = tenantId.toLowerCase();
	if (home?.id.toLowerCase() === wanted) return 'home';
	return partners.some(({ id }) => id.toLowerCase() === wanted) ? 'partner' : null;
}

export type AskResult =
	| {
			readonly kind: 'asked';
			readonly bridge: BridgeRow;
			readonly connection: ConnectionRow;
			readonly url: string;
	  }
	| { readonly kind: 'not found' }
	| { readonly kind: 'not running'; readonly bridge: BridgeRow }
	// A connection URL for a bridge whose organization has not agreed to be linked with Microsoft Teams.
	| { readonly kind: 'agreement required'; readonly bridge: BridgeRow }
	| { readonly kind: 'home tenant exists'; readonly bridge: BridgeRow }
	// People whom the bridge would not take on its allowlist as the tenant connects.
	| {
			readonly kind: 'invalid people';
			readonly bridge: BridgeRow;
			readonly issues: readonly PersonIssue[];
	  }
	// An update URL for a tenant that the bridge does not hold.
	| { readonly kind: 'tenant not found'; readonly bridge: BridgeRow }
	// An update URL for a tenant whose changes are made by hand, or with the script, as they were: no
	// session set it up, so that no record tells what is left in it, or the platform's settings name no
	// onboarding app, so that no session runs.
	| { readonly kind: 'by hand'; readonly bridge: BridgeRow };

// Gives a URL for a tenant to connect to the bridge in its role, or, for a tenant that a session set
// up, to apply the changes waiting in it: its token goes to whoever asked in the answer, and nowhere
// else. The URL keeps its author, whose name its use is recorded under. No tenant connects before the
// agreement of the organization (#578), and an update URL, which also takes people out of a tenant, is
// given without it.
export async function askConnection(
	deps: BridgeRunnerDeps,
	author: TraceAuthor,
	bridgeId: string,
	request: ConnectionRequest
): Promise<AskResult> {
	const bridge = await findBridge(deps.database, bridgeId);
	if (bridge === null || bridge.state === 'deleted') return { kind: 'not found' };
	if (!isConnectable(bridge)) return { kind: 'not running', bridge };
	let role: ConnectionRole;
	let people: readonly ExpectedPerson[] = [];
	if (request.kind === 'connect') {
		if ((await findAgreement(deps.database, bridge.id)) === null) {
			return { kind: 'agreement required', bridge };
		}
		const refusal = findRoleRefusal(bridge, request.role);
		if (refusal !== null) return { kind: refusal, bridge };
		const checked = checkAskedPeople(bridge, request.people);
		if (checked.kind === 'invalid') {
			return { kind: 'invalid people', bridge, issues: checked.issues };
		}
		role = request.role;
		people = checked.people;
	} else {
		const held = findHeldRole(bridge, request.tenantId);
		if (held === null) return { kind: 'tenant not found', bridge };
		// Without an onboarding app the platform runs no session, so that every tenant is set up by hand,
		// even one whose earlier session left a record.
		const setups = await readTenantSetups(deps.database, bridge.id);
		if (deps.config.onboarding === null || !setups.has(request.tenantId.toLowerCase())) {
			return { kind: 'by hand', bridge };
		}
		role = held;
	}
	const token = makeRandomToken();
	const connection = await saveConnection(deps.database, {
		bridgeId: bridge.id,
		role,
		token,
		expiresAt: new Date(Date.now() + deps.config.connectionUrlLifetimeMs),
		...(request.kind === 'update' ? { forTenantId: request.tenantId.toLowerCase() } : {}),
		people,
		author
	});
	deps.logger.info(
		{
			bridge: bridge.id,
			organization: bridge.organizationId,
			connection: connection.id,
			role,
			...(people.length === 0 ? {} : { people: people.length }),
			...(connection.forTenantId === null ? {} : { forTenantId: connection.forTenantId })
		},
		'connection url asked'
	);
	return {
		kind: 'asked',
		bridge,
		connection,
		url: makeConnectionUrl(deps.config.publicUrl, token)
	};
}
