import { z } from 'zod';

import { defineCommand, type Command } from './command.js';
import type { Fact } from './results.js';
import { isGuid, scrubPath } from './scrub.js';
import { recordCall, sessionName } from './steps.js';

const MAX_PICKS = 20;

export const genericCommands: readonly Command[] = [
	defineCommand({
		name: 'graph',
		help:
			'Reads anything of Graph in a session, a GET and nothing else: a call that changes a tenant has a command of its own, which lists what it made for the cleanup. ' +
			'The file keeps the status, the request id, and the booleans, numbers and ids at the paths in pick. ' +
			'Arguments: session, path, query, pick.',
		args: z.strictObject({
			session: sessionName,
			path: z.string().regex(/^\/[^\s?#]*$/, 'A path of Graph, with no query'),
			query: z.record(z.string(), z.string()).optional(),
			pick: z
				.array(z.string().regex(/^[A-Za-z0-9_.@]+$/, 'Not a path into the answer'))
				.max(MAX_PICKS)
				.default([])
		}),
		run: async (context, args) => {
			const session = context.sessions.require(args.session);
			const call = await context.calls.graph(
				session,
				{
					method: 'GET',
					path: args.path,
					...(args.query === undefined ? {} : { query: args.query })
				},
				z.unknown()
			);
			const answer = call.result.ok ? call.result.value : null;
			recordCall(context, 'graph', null, session, call, {
				facts: {
					path: scrubPath(args.path),
					...Object.fromEntries(
						args.pick.map((path): [string, Fact] => [`pick:${path}`, pickFact(answer, path)])
					)
				}
			});
		}
	})
];

// What a path leads to in an answer, if it is a boolean, a number or an id: any other text may be a
// name or an address, so the file says there was one and not what.
function pickFact(answer: unknown, path: string): Fact {
	let value = answer;
	for (const key of path.split('.')) {
		if (!isRecord(value)) return null;
		value = value[key];
	}
	if (typeof value === 'boolean' || typeof value === 'number') return value;
	if (isGuid(value)) return value.toLowerCase();
	return value === undefined || value === null ? null : '<withheld>';
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null;
}
