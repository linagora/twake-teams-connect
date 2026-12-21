import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';

import { reportError } from '../../infra/errors.js';
import type { AllowlistTenantLink } from '../bridges/allowlist-links.js';
import type { LdapRestError } from '../directory/ldap-rest.js';
import type { AllowlistChange } from './allowlist-changes.js';
import {
	fetchEntryPeople,
	fetchListing,
	type DirectoryState,
	type EntryPerson
} from './allowlist-people.js';
import { getCaller } from './caller.js';
import type { ApiContext } from './context.js';
import type { BridgeView, TenantsView } from './organization-overview-routes.js';
import { getOrganizationScope } from './organization-scope.js';

// What the console tells of an organization's allowlist: the bridge that keeps it, the tenants its
// entries name, each entry with the person the directory gives for it and the state of their link in
// each tenant, in the bridge's order, and how the directory answered.
export interface AllowlistView {
	// Null for an organization without a bridge, which has no allowlist.
	readonly bridge: BridgeView | null;
	readonly tenants: TenantsView;
	readonly directory: DirectoryState;
	readonly entries: readonly AllowlistEntryView[];
}

export interface AllowlistEntryView {
	readonly matrixUserId: string;
	// The address the person's Teams accounts carry, which may be another than the directory's.
	readonly email: string;
	readonly person: EntryPerson;
	readonly tenants: readonly AllowlistTenantLink[];
}

// The entry an address names, a Matrix user id that Fastify gives decoded.
const matrixUserIdParams = z.object({ matrixUserId: z.string() });

// How a change of an entry is answered. A change is answered once the bridge runs with it, and says
// when, or that it changed nothing, as an entry that is as asked already, which the bridge does not
// start again for. The bridge's refusals come as words, not as the platform's English: the console
// words them.
function answerChange(reply: FastifyReply, change: AllowlistChange): FastifyReply {
	switch (change.kind) {
		case 'changed':
			return reply.send(
				change.hasChanged
					? { changed: true, appliedAt: new Date().toISOString() }
					: { changed: false }
			);
		case 'invalid':
			return reply.code(400).send({ error: 'invalid', issues: change.issues });
		case 'not found':
			return reply.code(404).send({ error: 'not found' });
		case 'not listed':
			return reply.code(422).send({ error: 'not listed' });
		case 'not running':
			return reply.code(409).send({ error: 'not running', state: change.state });
		case 'directory unavailable':
			return reply.code(503).send({ error: 'unavailable' });
		case 'failed':
			// The step of the bridge's own is named, with whether the allowlist is saved. Its reason, which is
			// the platform's English, stays in the trace.
			return reply.code(502).send({ error: 'failed', step: change.step, saved: change.isSaved });
	}
}

// Tells that the directory failed a lookup of the allowlist's people, with the request's id and the
// application the call comes through.
function makeDirectoryFailureReporter(
	context: ApiContext,
	request: FastifyRequest
): (error: LdapRestError) => void {
	const { application } = getCaller(request);
	return (error) => {
		reportError(
			context.logger,
			error,
			{ requestId: request.id },
			`${application} allowlist directory failed`
		);
	};
}

// The allowlist with each person's links, in the organization's scope.
export function registerOrganizationAllowlistReadRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.get('/allowlist', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const read = await context.platform.reads.readAllowlist(organization.id);
		if (read === null) {
			return reply.send({
				bridge: null,
				tenants: { home: null, partners: [] },
				directory: 'available',
				entries: []
			} satisfies AllowlistView);
		}
		const people = await fetchEntryPeople(
			context.workplaceDirectory,
			organization.id,
			read.entries.map(({ matrixUserId }) => matrixUserId),
			makeDirectoryFailureReporter(context, request)
		);
		return reply.send({
			bridge: { state: read.state },
			tenants: { home: read.home, partners: read.partners },
			directory: people.state,
			entries: read.entries.map((entry): AllowlistEntryView => ({
				matrixUserId: entry.matrixUserId,
				email: entry.email,
				person: people.findPerson(entry.matrixUserId),
				tenants: entry.tenants
			}))
		} satisfies AllowlistView);
	});
}

// The changes of its entries, in the same scope.
export function registerOrganizationAllowlistChangeRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.put('/allowlist/:matrixUserId', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const { matrixUserId } = matrixUserIdParams.parse(request.params);
		return answerChange(
			reply,
			await context.platform.changes.setAllowlistEntry(
				request,
				organization.id,
				matrixUserId,
				request.body,
				() =>
					fetchListing(
						context.workplaceDirectory,
						organization.id,
						matrixUserId,
						makeDirectoryFailureReporter(context, request)
					)
			)
		);
	});

	scope.delete('/allowlist/:matrixUserId', async (request, reply) => {
		const organization = getOrganizationScope(request);
		const { matrixUserId } = matrixUserIdParams.parse(request.params);
		return answerChange(
			reply,
			await context.platform.changes.removeAllowlistEntry(request, organization.id, matrixUserId)
		);
	});
}

// What the console has of the allowlist: its reads and its changes.
export function registerOrganizationAllowlistRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	registerOrganizationAllowlistReadRoutes(scope, context);
	registerOrganizationAllowlistChangeRoutes(scope, context);
}
