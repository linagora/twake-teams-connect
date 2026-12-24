import { z } from 'zod';

import { defineCommand, type Command } from './command.js';
import { LISTED_KINDS, readCreated } from './results.js';
import { objectId, opaqueId, recordCall, sessionName } from './steps.js';

export const cleanupCommands: readonly Command[] = [
	defineCommand({
		name: 'created',
		help: 'Lists what the run created in a tenant and has not deleted yet, from its results file.',
		args: z.strictObject({}),
		run: async ({ results, settings }) => {
			results.say({ type: 'created', items: readCreated(settings.resultsFile) });
		}
	}),
	defineCommand({
		name: 'cleanup',
		help:
			'Deletes one thing the run created, in the session of a person who may: guest, team, servicePrincipal, assignment or grant. ' +
			'Arguments: session, kind, id, parent (the service principal of an assignment).',
		args: z
			.strictObject({
				session: sessionName,
				kind: z.enum(LISTED_KINDS),
				id: opaqueId,
				parent: objectId.optional()
			})
			.refine((args) => args.kind !== 'assignment' || args.parent !== undefined, {
				path: ['parent'],
				message: 'An assignment is deleted through its service principal'
			}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const path = {
				guest: `/users/${args.id}`,
				team: `/groups/${args.id}`,
				servicePrincipal: `/servicePrincipals/${args.id}`,
				assignment: `/servicePrincipals/${args.parent}/appRoleAssignedTo/${args.id}`,
				grant: `/oauth2PermissionGrants/${args.id}`
			}[args.kind];
			const call = await context.calls.graph(session, { method: 'DELETE', path }, z.unknown());
			// A thing that is not there any more is as deleted as one the call removed.
			const isGone = call.result.ok || call.answer?.status === 404;
			const listed = {
				kind: args.kind,
				id: args.id,
				...(args.parent === undefined ? {} : { parent: args.parent })
			};
			recordCall(context, 'cleanup', null, session, call, {
				ids: { id: args.id, ...(args.parent === undefined ? {} : { parent: args.parent }) },
				facts: { kind: args.kind, alreadyGone: !call.result.ok && isGone },
				...(isGone ? { deleted: [listed] } : {})
			});
		}
	})
];
