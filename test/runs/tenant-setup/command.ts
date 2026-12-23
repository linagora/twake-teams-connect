import type { z } from 'zod';

import type { CallbackServer } from '../../harness/sign-in-callback.js';
import type { KnownChat } from './chats.js';
import type { MicrosoftCalls } from './microsoft.js';
import type { Results } from './results.js';
import type { SessionStore } from './sessions.js';
import type { RunSettings } from './settings.js';

// What a command works with. The run keeps nothing else: its tokens are in the session store, in
// memory, and what it learned is in the results.
export interface RunContext {
	readonly settings: RunSettings;
	readonly results: Results;
	readonly callbacks: CallbackServer;
	readonly sessions: SessionStore;
	readonly calls: MicrosoftCalls;
	// The redemption URLs of the invitations the run made, which Microsoft returns with each
	// invitation, by the id of the account they invite. They are in memory, and shown only by the
	// command that asks for one.
	readonly redemptionUrls: Map<string, string>;
	// The chats of the questions on messages, by the label the agent gave each, in memory alone.
	readonly chats: Map<string, KnownChat>;
	// Asks the maintainer to open a page: the run prints its address and what to do there.
	askToOpen(page: PageToOpen): void;
}

export interface PageToOpen {
	readonly command: string;
	readonly url: string;
	// What the maintainer must do, in words: the account to use, what to look at.
	readonly instruction: string;
}

// A problem the maintainer or the agent can act on, which never quotes a token, a code or an
// address: it is printed as it is.
export class RunProblem extends Error {}

export type Outcome =
	{ readonly ok: true } | { readonly ok: false; readonly problems: readonly string[] };

export interface Command {
	readonly name: string;
	readonly help: string;
	run(context: RunContext, argument: unknown): Promise<Outcome>;
}

export interface CommandSpec<S extends z.ZodType> {
	readonly name: string;
	// One line: what the command does, and its arguments.
	readonly help: string;
	readonly args: S;
	readonly run: (context: RunContext, args: z.output<S>) => Promise<void>;
}

export function defineCommand<S extends z.ZodType>(spec: CommandSpec<S>): Command {
	return {
		name: spec.name,
		help: spec.help,
		run: async (context, argument) => {
			const parsed = spec.args.safeParse(argument);
			if (!parsed.success) {
				// The messages name the argument and what is wrong, never the value it held.
				const problems = parsed.error.issues.map(
					(issue) => `${issue.path.map(String).join('.') || 'arguments'}: ${issue.message}`
				);
				return { ok: false, problems };
			}
			await spec.run(context, parsed.data);
			return { ok: true };
		}
	};
}
