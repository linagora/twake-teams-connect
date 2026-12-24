import type { FastifyInstance } from 'fastify';

import { reportError } from '../../infra/errors.js';
import type { BridgeViewState } from '../bridges/states.js';
import type { SetUpTenant } from '../connections/setups.js';
import { LdapRestError, type DirectoryAdmin } from '../directory/ldap-rest.js';
import type { ApiContext } from './context.js';
import { getOrganizationScope, type OrganizationScope } from './organization-scope.js';
import type { OrganizationBridgeRead } from './reads.js';

// What an application tells of an organization on its screen, read-only: its bridge's state and its
// tenants.
export interface OrganizationSummary {
	readonly id: string;
	// What the directory says of the organization, known to an organization admin: a platform admin
	// opens organizations by their id, and the directory's two reads do not name an organization
	// from its id.
	readonly name: string | null;
	readonly domain: string | null;
	// Null for an organization without a bridge, or whose bridge is deleted.
	readonly bridge: BridgeView | null;
	readonly tenants: TenantsView;
}

// What the console tells of it: the summary, and the people the directory lists as its owner and
// admins.
export interface OrganizationView extends OrganizationSummary {
	readonly admins: AdminsView;
}

export interface BridgeView {
	readonly state: BridgeViewState;
}

// The tenants the bridge holds, each with how it was set up: none for a bridge that waits for its
// home tenant, and the partner tenants it has so far.
export interface TenantsView {
	readonly home: SetUpTenant | null;
	readonly partners: readonly SetUpTenant[];
}

export type AdminView = Pick<DirectoryAdmin, 'uid' | 'displayName' | 'mail' | 'role' | 'status'>;

// What the directory says of the organization's admins, or why it says nothing: the rest of the
// screen is shown all the same.
export type AdminsView =
	| { readonly state: 'listed'; readonly admins: readonly AdminView[] }
	// The directory does not answer.
	| { readonly state: 'unavailable' }
	// The directory does not know the organization.
	| { readonly state: 'unknown' }
	// The platform has no credential for the directory.
	| { readonly state: 'unconfigured' };

// Each field named, so that a field the directory's reads come to carry does not go on to the
// console with the others.
function toAdminView({ uid, displayName, mail, role, status }: DirectoryAdmin): AdminView {
	return { uid, displayName, mail, role, status };
}

function summarizeOrganization(
	organization: OrganizationScope,
	read: OrganizationBridgeRead | null
): OrganizationSummary {
	return {
		id: organization.id,
		name: organization.directoryOrganization?.name ?? null,
		// The domain of the organization's people is its homeserver's server name, which the
		// directory's own tells an organization admin and the bridge's tells a platform admin.
		domain: organization.directoryOrganization?.domain ?? read?.serverName ?? null,
		bridge: read === null ? null : { state: read.state },
		tenants: { home: read?.home ?? null, partners: read?.partners ?? [] }
	};
}

export function registerOrganizationOverviewRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	const fetchAdmins = async (
		organization: OrganizationScope,
		requestId: string
	): Promise<AdminsView> => {
		if (context.workplaceDirectory === null) return { state: 'unconfigured' };
		try {
			const admins = await context.workplaceDirectory.fetchAdmins(organization.id);
			return admins === null
				? { state: 'unknown' }
				: { state: 'listed', admins: admins.map(toAdminView) };
		} catch (error: unknown) {
			if (!(error instanceof LdapRestError)) throw error;
			reportError(context.logger, error, { requestId }, 'console organization admins failed');
			return { state: 'unavailable' };
		}
	};

	scope.get('/', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const [read, admins] = await Promise.all([
			context.platform.reads.readOrganizationBridge(organization.id),
			fetchAdmins(organization, request.id)
		]);
		// A platform admin may ask for an organization that exists nowhere: only its bridge or the
		// directory says that it does, where an organization admin's own organization is known to be
		// there. Without either, the platform cannot tell, when the directory does not answer, and
		// answers that it does not, when the directory cannot know it.
		if (read === null && organization.directoryOrganization === null) {
			if (admins.state === 'unavailable') return reply.code(503).send({ error: 'unavailable' });
			if (admins.state !== 'listed') return reply.code(404).send({ error: 'not found' });
		}
		const view: OrganizationView = { ...summarizeOrganization(organization, read), admins };
		return reply.send(view);
	});
}

// What Twake Pro tells of the organization it is on: the summary, with the people the directory
// lists as its owner and admins left out, which Twake Pro knows better.
export function registerOrganizationSummaryRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.get('/', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const read = await context.platform.reads.readOrganizationBridge(organization.id);
		return reply.send(summarizeOrganization(organization, read));
	});
}
