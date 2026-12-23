import { createInterface } from 'node:readline';

import { startCallbackServer, type CallbackServer } from '../../harness/sign-in-callback.js';
import { RunProblem, type Command, type RunContext } from './command.js';
import { makeMicrosoftCalls } from './microsoft.js';
import { makeResults, type Results } from './results.js';
import { makeSessionStore } from './sessions.js';
import { loadRunSettings } from './settings.js';
import { makeCommandTable } from './table.js';

// The run of the tenant setup against Microsoft (docs/research/2026-12-23-tenant-setup-run.md).
// The agent starts it, sends it a command a line on its standard input, and reads what it prints, a
// JSON object a line. The maintainer signs in and consents where a page opens. Tokens stay in this
// process's memory: the results file and the output hold ids, statuses and error codes.

async function main(): Promise<number> {
	const loaded = loadRunSettings(process.env);
	if (!loaded.ok) {
		for (const { key, problem } of loaded.invalid) process.stderr.write(`${key}: ${problem}\n`);
		return 1;
	}
	const { value: settings } = loaded;
	const results = makeResults(settings.resultsFile);
	let callbacks: CallbackServer;
	try {
		callbacks = await startCallbackServer(settings.callbackPort);
	} catch (error: unknown) {
		const code = error instanceof Error && 'code' in error ? String(error.code) : 'unknown';
		process.stderr.write(`RUN_CALLBACK_PORT: Not available (${code})\n`);
		return 1;
	}
	const context: RunContext = {
		settings,
		results,
		callbacks,
		sessions: makeSessionStore(),
		calls: makeMicrosoftCalls(settings),
		redemptionUrls: new Map(),
		chats: new Map(),
		askToOpen: (page) => {
			results.say({ type: 'action', ...page });
		}
	};
	const table = makeCommandTable();
	results.say({
		type: 'ready',
		callbackPort: callbacks.port,
		apps: Object.entries(settings.apps)
			.filter(([, app]) => app !== null)
			.map(([name]) => name)
	});

	const input = createInterface({ input: process.stdin });
	const queue = makeQueue();
	input.on('line', (line) => {
		const text = line.trim();
		if (text === '') return;
		// An abort is not queued behind the command it is meant to end.
		if (text === 'abort') {
			callbacks.abort();
			results.say({ type: 'aborted' });
			return;
		}
		queue.push(() => runLine(text, table, context, () => input.close()));
	});
	await new Promise<void>((resolve) => input.once('close', resolve));
	// Closing the interface leaves standard input open, and a pipe that the agent keeps open would
	// keep the run alive after `quit`.
	process.stdin.destroy();
	callbacks.stopWaiting();
	await queue.idle();
	await callbacks.close();
	return 0;
}

// The commands run one at a time, in the order they came: a command that waits for the maintainer
// holds the ones after it.
function makeQueue(): { push(work: () => Promise<void>): void; idle(): Promise<void> } {
	const waiting: (() => Promise<void>)[] = [];
	let running: Promise<void> | null = null;
	const drain = async (): Promise<void> => {
		try {
			for (let work = waiting.shift(); work !== undefined; work = waiting.shift()) await work();
		} finally {
			running = null;
		}
	};
	return {
		push: (work) => {
			waiting.push(work);
			running ??= drain();
		},
		idle: async () => {
			await running;
		}
	};
}

async function runLine(
	line: string,
	table: readonly Command[],
	context: RunContext,
	quit: () => void
): Promise<void> {
	const { results } = context;
	const space = line.search(/\s/);
	const name = space === -1 ? line : line.slice(0, space);
	if (name === 'quit') {
		quit();
		return;
	}
	const finish = (ok: boolean): void => results.say({ type: 'done', command: name, ok });
	const command = table.find((candidate) => candidate.name === name);
	if (command === undefined) {
		results.say({ type: 'error', command: name, message: 'Not a command: send help' });
		finish(false);
		return;
	}
	const argument = readArgument(space === -1 ? '' : line.slice(space).trim());
	if (argument === null) {
		results.say({ type: 'error', command: name, message: 'The arguments are not a JSON object' });
		finish(false);
		return;
	}
	try {
		const outcome = await command.run(context, argument.value);
		if (!outcome.ok) {
			results.say({ type: 'error', command: name, message: outcome.problems.join('; ') });
		}
		finish(outcome.ok);
	} catch (error: unknown) {
		sayError(results, name, error);
		finish(false);
	}
}

// The arguments of a command: nothing, or one JSON object. What a bad line held is not repeated, as
// it may be an address.
function readArgument(text: string): { readonly value: object } | null {
	if (text === '') return { value: {} };
	try {
		const parsed: unknown = JSON.parse(text);
		return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
			? { value: parsed }
			: null;
	} catch {
		return null;
	}
}

// A problem the run names is printed as it is. Any other error's text may quote what it was
// working on, so only its kind is.
function sayError(results: Results, command: string, error: unknown): void {
	if (error instanceof RunProblem) {
		results.say({ type: 'error', command, message: error.message });
		return;
	}
	results.say({
		type: 'error',
		command,
		message: `The command failed unexpectedly (${error instanceof Error ? error.name : typeof error})`
	});
}

// An error nobody expected ends the run with its kind alone: its message may quote what it was
// working on.
try {
	process.exitCode = await main();
} catch (error: unknown) {
	process.stderr.write(`The run failed: ${error instanceof Error ? error.name : typeof error}\n`);
	process.exitCode = 1;
}
