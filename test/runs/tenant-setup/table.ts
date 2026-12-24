import { z } from 'zod';

import { accountCommands } from './accounts.js';
import { authorizeCommands } from './authorize.js';
import { bookkeepingCommands } from './bookkeeping.js';
import { chatCommands } from './chats.js';
import { cleanupCommands } from './cleanup.js';
import { defineCommand, type Command } from './command.js';
import { genericCommands } from './generic-call.js';
import { grantCommands } from './grants.js';
import { teamCommands } from './teams.js';

// Every command the run takes, in the order the help lists them.
export function makeCommandTable(): readonly Command[] {
	const table: Command[] = [];
	const help = defineCommand({
		name: 'help',
		help: 'Lists these commands. A command is a line: its name, then its arguments as one JSON object.',
		args: z.strictObject({}),
		run: async ({ results }) => {
			results.say({
				type: 'help',
				commands: table.map(({ name, help: line }) => ({ name, help: line }))
			});
		}
	});
	table.push(
		help,
		...authorizeCommands,
		...accountCommands,
		...grantCommands,
		...teamCommands,
		...chatCommands,
		...genericCommands,
		...cleanupCommands,
		...bookkeepingCommands
	);
	return table;
}
