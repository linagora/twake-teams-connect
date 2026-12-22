import { z } from 'zod';

import { defineCommand, type Command } from './command.js';
import { makeRecord } from './results.js';
import { maskAddresses } from './scrub.js';

export const bookkeepingCommands: readonly Command[] = [
	defineCommand({
		name: 'note',
		help: 'Records what the maintainer saw on a page, in a line, with no address. Arguments: text.',
		args: z.strictObject({ text: z.string().min(1).max(500) }),
		run: async ({ results }, { text }) => {
			results.record(makeRecord('note', { facts: { note: maskAddresses(text) } }));
		}
	})
];
