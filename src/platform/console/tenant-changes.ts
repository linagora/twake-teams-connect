import type { FastifyRequest } from 'fastify';
import { z } from 'zod';

import type { BridgeRunnerDeps } from '../bridges/creation.js';
import { findOrganizationBridge } from '../bridges/store.js';
import { CONNECTION_ROLES, type ConnectionRole } from '../schema.js';
import type { SpentReason } from '../connections/pending.js';
import { askConnectionAs, recordInvalidAsk, revokeConnectionAs } from '../trace/changes.js';
import { recordChange } from '../trace/recording.js';
import { makeAuthor } from './author.js';
import { getPerson } from './context.js';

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
}

// A connection URL given, which the answer holds once: the platform keeps a hash of its token.
export interface GivenConnection {
	readonly id: string;
	readonly role: ConnectionRole;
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
	| { readonly kind: 'home tenant exists' };

// A connection URL revoked: it serves no more, and its page says so.
export interface RevokedConnection {
	readonly id: string;
	readonly role: ConnectionRole;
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

export interface TenantChangesDeps {
	readonly bridges: BridgeRunnerDeps;
}

// A connection URL is asked for a role, and nothing else, so that a mistyped key asks for nothing.
const askBodySchema = z.strictObject({ role: z.enum(CONNECTION_ROLES) });

export function makeTenantChanges({ bridges }: TenantChangesDeps): TenantChanges {
	return {
		askConnection: async (request, organization, body) => {
			const author = makeAuthor(getPerson(request));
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
			const result = await askConnectionAs(bridges, author, bridge.id, asked.data.role);
			switch (result.kind) {
				case 'asked':
					return {
						kind: 'asked',
						connection: {
							id: result.connection.id,
							role: result.connection.role,
							url: result.url,
							expiresAt: result.connection.expiresAt.toISOString()
						}
					};
				case 'not found':
				case 'not running':
				case 'home tenant exists':
					return { kind: result.kind };
			}
		},
		revokeConnection: async (request, organization, connectionId) => {
			const author = makeAuthor(getPerson(request));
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
							expiresAt: result.connection.expiresAt.toISOString(),
							revokedAt: result.connection.revokedAt.toISOString()
						}
					};
				case 'not found':
					return { kind: 'not found' };
				case 'spent':
					return { kind: 'spent', reason: result.reason };
			}
		}
	};
}
