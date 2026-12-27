import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import { tenantId as tenantIdSchema, type Tenant } from '../../config.js';
import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findOrganizationBridge, type BridgeRow } from '../bridges/store.js';
import type { TenantsOrAllowlist } from '../bridges/tenants-and-allowlist.js';
import { normalizeTenants } from '../bridges/tenants.js';
import { runUntilSaved, type EndLogWords } from '../bridges/until-saved.js';
import { countTenantAccountsMade } from '../connections/accounts.js';
import type { SpentReason } from '../connections/pending.js';
import { describeBridgeProgress, type BridgeProgress } from '../connections/tenants.js';
import { CONNECTION_ROLES, type ConnectionRole } from '../schema.js';
import {
	askConnectionAs,
	changeTenantsOrAllowlistAs,
	recordInvalidAsk,
	revokeConnectionAs
} from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import type { TraceAuthor } from '../trace/store.js';
import { makeAuthor } from './author.js';
import { checkCorrection, type TenantIssue } from './tenant-correction.js';

// What the Tenants section changes: the connection URLs an organization admin asks for and revokes,
// and the tenants they correct and disconnect. Each takes the request of the person who asked, makes
// the change as that person through the platform's traced changes, and answers in codes that the
// console words in its own languages, never in the platform's.
export interface TenantChanges {
	// Asks a connection URL for the organization's bridge, for the role the body names.
	askConnection(request: FastifyRequest, organization: string, body: unknown): Promise<ConsoleAsk>;
	// Revokes a connection URL of the organization's bridge that is still pending, by its id.
	revokeConnection(
		request: FastifyRequest,
		organization: string,
		connectionId: string
	): Promise<ConsoleRevocation>;
	// Changes the name and the email domains of one of the organization's tenants, home or partner,
	// by its id, to those the body gives.
	correctTenant(
		request: FastifyRequest,
		organization: string,
		tenantId: string,
		body: unknown
	): Promise<ConsoleTenantChange>;
	// Takes one of the organization's tenants, home or partner, out of its bridge, by its id: the links
	// made in it end, as a change of the bridge's tenants ends them, and the bridge waits for a home
	// tenant when it was the home tenant.
	disconnectTenant(
		request: FastifyRequest,
		organization: string,
		tenantId: string
	): Promise<ConsoleTenantChange>;
}

// A connection URL given, which the answer holds once: the platform keeps a hash of its token.
export interface GivenConnection {
	readonly id: string;
	readonly role: ConnectionRole;
	// The tenant that an update URL is for, null for a connection URL.
	readonly tenantId: string | null;
	readonly url: string;
	readonly expiresAt: string;
}

export type ConsoleAsk =
	| { readonly kind: 'asked'; readonly connection: GivenConnection }
	// The body names no role of a connection.
	| { readonly kind: 'invalid' }
	// The organization has no bridge.
	| { readonly kind: 'not found' }
	// The bridge neither runs nor waits for its home tenant.
	| { readonly kind: 'not running' }
	| { readonly kind: 'home tenant exists' }
	// The body names a tenant that the organization's bridge does not hold.
	| { readonly kind: 'tenant not found' }
	// The tenant is set up by hand, or by the script: no session did it, so that no update URL applies.
	| { readonly kind: 'by hand' };

// A connection URL revoked: it serves no more, and its page says so.
export interface RevokedConnection {
	readonly id: string;
	readonly role: ConnectionRole;
	readonly tenantId: string | null;
	readonly expiresAt: string;
	readonly revokedAt: string;
}

export type ConsoleRevocation =
	| { readonly kind: 'revoked'; readonly connection: RevokedConnection }
	// The organization has no bridge, or its bridge has no such connection URL, as one of another
	// organization's bridge or a text that is no id.
	| { readonly kind: 'not found' }
	// The URL can no longer be revoked: its tenant connected through it, it expired or it was revoked.
	| { readonly kind: 'spent'; readonly reason: SpentReason };

// What a disconnection leaves in the tenant, in words that the application words in its own languages: the
// LINAGORA app, whose enterprise application and consent stay, and the guest accounts that the setups made,
// as many as the platform's records tell, which stay with their access to what the tenant gave them.
export type StayingInTenant =
	{ readonly kind: 'app' } | { readonly kind: 'guest accounts'; readonly count: number };

// How a change of the tenants came to the person who asked: the tenants are saved, and the bridge
// goes on with them in its turn, as the state it reads next says; or nothing was saved.
export type ConsoleTenantChange =
	| {
			readonly kind: 'saved';
			readonly tenants: { readonly home: Tenant | null; readonly partners: readonly Tenant[] };
			// What the bridge does with them: it starts (minutes), it starts again (seconds), or it
			// waits for its home tenant.
			readonly progress: BridgeProgress;
			// What the tenant still holds of the platform, where the change was its disconnection.
			readonly staysInTenant?: readonly StayingInTenant[];
	  }
	// A value the bridge would refuse, by what is wrong with it.
	| { readonly kind: 'invalid'; readonly issues: readonly TenantIssue[] }
	// The organization has no bridge, or its bridge holds no such tenant, or what names it is no id.
	| { readonly kind: 'not found' }
	// The bridge takes no change of its tenants now: it is being created or deleted.
	| { readonly kind: 'not running' }
	// The change stopped before it saved anything, at this step of the platform's own.
	| { readonly kind: 'failed'; readonly step: string };

export interface TenantChangesDeps {
	readonly bridges: BridgeRunnerDeps;
}

// A connection URL is asked for a role, and an update URL for a connected tenant, by its id, and
// nothing else, so that a mistyped key asks for nothing.
const askBodySchema = z.union([
	z.strictObject({ role: z.enum(CONNECTION_ROLES) }),
	z.strictObject({ tenantId: tenantIdSchema })
]);

// The bridge and the tenant a request names, as far as the platform knows them, which a refusal
// records: the bridge of the organization, if it has one, and the tenant's id, if the text is one.
interface NamedTenant {
	readonly bridge: BridgeRow | null;
	readonly tenantId: string | null;
}

// What the console's own words say about how a change ends after the answer, for the log.
const END_LOG_WORDS: EndLogWords = {
	made: 'tenants change made',
	notReady: 'tenants change saved, bridge not ready',
	failed: 'tenants change failed after the answer',
	notReported: 'tenants change end not reported'
};

// A tenant's id as the platform keeps it, or null for a text that is none.
function findTenantId(text: string): string | null {
	const id = tenantIdSchema.safeParse(text);
	return id.success ? id.data : null;
}

export function makeTenantChanges({ bridges }: TenantChangesDeps): TenantChanges {
	const fetchNamedTenant = async (organization: string, text: string): Promise<NamedTenant> => ({
		bridge: await findOrganizationBridge(bridges.database, organization),
		tenantId: findTenantId(text)
	});
	// A refusal is recorded as a change of the tenants is, by the word the API answers it with.
	const recordRefusal = (
		author: TraceAuthor,
		organization: string,
		{ bridge, tenantId }: NamedTenant,
		outcome: 'not found' | 'invalid'
	): Promise<void> =>
		recordChange(bridges, author, {
			action: 'tenants.set',
			organizationId: organization,
			targets: [
				...(bridge === null ? [] : [{ kind: 'bridge', id: bridge.id, change: null } as const]),
				...(tenantId === null ? [] : [{ kind: 'tenant', id: tenantId, change: null } as const])
			],
			outcome
		});
	// Makes the change as the person, and answers once the tenants are saved.
	const changeTenants = async (
		author: TraceAuthor,
		organization: string,
		bridge: BridgeRow,
		change: TenantsOrAllowlist
	): Promise<ConsoleTenantChange> => {
		const started = await runUntilSaved(
			bridges.logger,
			{ bridge: bridge.id, organization, change: change.kind },
			(listener) => changeTenantsOrAllowlistAs(bridges, author, bridge.id, change, listener),
			END_LOG_WORDS
		);
		if (started.kind === 'saved') return describeSaved(started.bridge);
		const { result } = started;
		switch (result.kind) {
			case 'changed':
				return describeSaved(result.bridge);
			case 'not found':
			case 'not running':
				return { kind: result.kind };
			case 'invalid':
				// The only value that the bridge refuses after the console checked them is a name that
				// another tenant has.
				return {
					kind: 'invalid',
					issues: result.issues.some(({ path }) => path === 'name')
						? [{ field: 'name', problem: 'taken' }]
						: []
				};
			case 'failed':
				return { kind: 'failed', step: result.step };
		}
	};

	return {
		askConnection: async (request, organization, body) => {
			const author = makeAuthor(request);
			const bridge = await findOrganizationBridge(bridges.database, organization);
			if (bridge === null) {
				await recordChange(bridges, author, {
					action: 'connection.ask',
					organizationId: organization,
					targets: [],
					outcome: 'not found'
				});
				return { kind: 'not found' };
			}
			const asked = askBodySchema.safeParse(body);
			if (!asked.success) {
				await recordInvalidAsk(bridges, author, bridge.id);
				return { kind: 'invalid' };
			}
			const result = await askConnectionAs(
				bridges,
				author,
				bridge.id,
				'role' in asked.data
					? { kind: 'connect', role: asked.data.role, people: [] }
					: { kind: 'update', tenantId: asked.data.tenantId }
			);
			switch (result.kind) {
				case 'asked':
					return {
						kind: 'asked',
						connection: {
							id: result.connection.id,
							role: result.connection.role,
							tenantId: result.connection.forTenantId,
							url: result.url,
							expiresAt: result.connection.expiresAt.toISOString()
						}
					};
				case 'invalid people':
					return { kind: 'invalid' };
				case 'not found':
				case 'not running':
				case 'home tenant exists':
				case 'tenant not found':
				case 'by hand':
					return { kind: result.kind };
			}
		},
		revokeConnection: async (request, organization, connectionId) => {
			const author = makeAuthor(request);
			const bridge = await findOrganizationBridge(bridges.database, organization);
			if (bridge === null) {
				await recordChange(bridges, author, {
					action: 'connection.revoke',
					organizationId: organization,
					targets: [],
					outcome: 'not found'
				});
				return { kind: 'not found' };
			}
			const result = await revokeConnectionAs(bridges, author, bridge.id, connectionId);
			switch (result.kind) {
				case 'revoked':
					return {
						kind: 'revoked',
						connection: {
							id: result.connection.id,
							role: result.connection.role,
							tenantId: result.connection.forTenantId,
							expiresAt: result.connection.expiresAt.toISOString(),
							revokedAt: result.connection.revokedAt.toISOString()
						}
					};
				case 'not found':
					return { kind: 'not found' };
				case 'spent':
					return { kind: 'spent', reason: result.reason };
			}
		},
		correctTenant: async (request, organization, tenantId, body) => {
			const author = makeAuthor(request);
			const named = await fetchNamedTenant(organization, tenantId);
			if (named.bridge === null || named.tenantId === null) {
				await recordRefusal(author, organization, named, 'not found');
				return { kind: 'not found' };
			}
			const checked = checkCorrection(body);
			if (checked.kind === 'invalid') {
				await recordRefusal(author, organization, named, 'invalid');
				return { kind: 'invalid', issues: checked.issues };
			}
			return changeTenants(author, organization, named.bridge, {
				kind: 'correction',
				tenantId: named.tenantId,
				...checked.correction
			});
		},
		disconnectTenant: async (request, organization, tenantId) => {
			const author = makeAuthor(request);
			const named = await fetchNamedTenant(organization, tenantId);
			if (named.bridge === null || named.tenantId === null) {
				await recordRefusal(author, organization, named, 'not found');
				return { kind: 'not found' };
			}
			const { bridge, tenantId: disconnected } = named;
			const changed = await changeTenants(author, organization, bridge, {
				kind: 'disconnection',
				tenantId: disconnected
			});
			if (changed.kind !== 'saved') return changed;
			return {
				...changed,
				staysInTenant: await describeStaying(bridges.database, bridge.id, disconnected)
			};
		}
	};
}

// What a disconnection leaves in the tenant: the app always, since the platform never takes it out of a
// tenant, and the guest accounts that its setups made, where there are some, which the records tell and the
// disconnection leaves in place.
async function describeStaying(
	database: BridgeRunnerDeps['database'],
	bridgeId: string,
	tenantId: string
): Promise<readonly StayingInTenant[]> {
	const accounts = await countTenantAccountsMade(database, { bridgeId, tenantId });
	return [
		{ kind: 'app' },
		...(accounts === 0 ? [] : [{ kind: 'guest accounts', count: accounts } as const])
	];
}

// What the person is told of the tenants once they are saved: the tenants the bridge holds, and
// what it does with them.
function describeSaved(bridge: BridgeRow): ConsoleTenantChange {
	const { home, partners } = normalizeTenants(bridge.tenants);
	return {
		kind: 'saved',
		tenants: { home: home ?? null, partners },
		progress: describeBridgeProgress(bridge)
	};
}
