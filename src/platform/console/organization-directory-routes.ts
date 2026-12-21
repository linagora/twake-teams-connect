import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

import { reportError } from '../../infra/errors.js';
import {
	LdapRestError,
	MIN_SEARCH_LENGTH,
	type DirectoryUsersPage
} from '../directory/ldap-rest.js';
import { toDirectoryPersonView, type DirectoryPersonView } from './allowlist-people.js';
import { getCaller } from './caller.js';
import type { ApiContext } from './context.js';
import { getOrganizationScope } from './organization-scope.js';

// A page of the organization's people, as the allowlist's search lists them: few enough to read, and
// the directory pages the rest.
const PEOPLE_PAGE_SIZE = 10;
const MAX_SEARCH_LENGTH = 100;

// A search and the page of its answer. A parameter the route does not know is refused, as the
// trace's are.
const searchSchema = z.strictObject({
	q: z.string().trim().min(MIN_SEARCH_LENGTH).max(MAX_SEARCH_LENGTH),
	page: z.coerce.number().int().min(1).default(1)
});

export interface DirectoryPageView {
	readonly people: readonly DirectoryPersonView[];
	readonly page: number;
	readonly hasNextPage: boolean;
}

// The organization's directory, searched by name or address a page at a time, which an organization
// admin picks the people of the allowlist from: the platform never reads the directory whole for
// them, which can be large.
export function registerOrganizationDirectoryRoutes(
	scope: FastifyInstance,
	context: ApiContext
): void {
	scope.get('/directory', async (request, reply) => {
		const query = searchSchema.safeParse(request.query);
		if (!query.success) return reply.code(400).send({ error: 'invalid' });
		const { workplaceDirectory } = context;
		if (workplaceDirectory === null) return reply.code(503).send({ error: 'unconfigured' });
		const organization = getOrganizationScope(request);
		// A person's account is on the bridge's server, which an organization without a bridge has none of.
		const bridge = await context.platform.reads.readOrganizationBridge(organization.id);
		if (bridge === null) return reply.code(404).send({ error: 'not found' });
		let read: DirectoryUsersPage | null;
		try {
			read = await workplaceDirectory.fetchUsers(organization.id, {
				page: query.data.page,
				limit: PEOPLE_PAGE_SIZE,
				search: query.data.q
			});
		} catch (error: unknown) {
			if (!(error instanceof LdapRestError)) throw error;
			reportError(
				context.logger,
				error,
				{ requestId: request.id },
				`${getCaller(request).application} directory search failed`
			);
			return reply.code(503).send({ error: 'unavailable' });
		}
		if (read === null) return reply.code(404).send({ error: 'not found' });
		return reply.send({
			people: read.users.map((user) => toDirectoryPersonView(user, bridge)),
			page: read.page,
			hasNextPage: read.hasNextPage
		} satisfies DirectoryPageView);
	});
}
