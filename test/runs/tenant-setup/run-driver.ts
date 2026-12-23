import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

import { findFreePort, runCommandToItsEnd } from '../../harness/service-process.js';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const ENTRY_POINT = 'test/runs/tenant-setup/run.ts';
const STOP_TIMEOUT_MS = 10_000;
const WAIT_TIMEOUT_MS = 30_000;
const POLL_MS = 25;

// A line the run prints: a JSON object whose type says what it is.
const eventSchema = z.looseObject({ type: z.string() });
export type RunEvent = z.infer<typeof eventSchema>;

// A line of the results file, as the maintainer and the agent read it: written here from the
// ticket's list, not from the run's own types.
const listedSchema = z.strictObject({
	kind: z.string(),
	id: z.string(),
	parent: z.string().optional()
});
const resultSchema = z.strictObject({
	at: z.string(),
	step: z.string(),
	call: z.string().nullable(),
	session: z.string().nullable(),
	tenantId: z.string().nullable(),
	ok: z.boolean(),
	status: z.number().nullable(),
	errorCode: z.string().nullable(),
	errorCodes: z.array(z.number()),
	requestId: z.string().nullable(),
	location: z.string().nullable(),
	failure: z.string().nullable(),
	ids: z.record(z.string(), z.union([z.string(), z.array(z.string())])),
	facts: z.record(z.string(), z.unknown()),
	created: z.array(listedSchema).optional(),
	deleted: z.array(listedSchema).optional()
});
export type RunResult = z.infer<typeof resultSchema>;

export interface CommandOutput {
	readonly events: readonly RunEvent[];
	readonly results: readonly RunResult[];
}

export interface StartedCommand {
	// The page the command asks the maintainer to open.
	readonly action: Promise<RunEvent>;
	readonly done: Promise<CommandOutput>;
}

export interface Run {
	readonly callbackPort: number;
	readonly resultsFile: string;
	// What the run printed, and logged on its error output.
	readonly printed: readonly RunEvent[];
	readonly logged: readonly string[];
	// Sends one command and gives what it printed once it is done.
	command(line: string): Promise<CommandOutput>;
	// Sends a command that waits for the maintainer.
	start(line: string): StartedCommand;
	// Sends a line the run takes at once, without waiting for the running command.
	send(line: string): void;
	readResults(): readonly RunResult[];
	// Everything the run wrote, for a search of what it must never write.
	readEverything(): string;
	// Closes the run's standard input, as the end of the agent's pipe does, and waits for its exit.
	end(): Promise<number | null>;
	// Waits for the run's exit with its standard input left open, as the agent's pipe stays open.
	exited(): Promise<number | null>;
	stop(): Promise<void>;
}

export type RunEnv = Readonly<Record<string, string>>;

// A run whose settings are wrong ends before it is ready: its exit code and all it wrote.
export async function runUntilItEnds(
	env: RunEnv
): Promise<{ readonly exitCode: number | null; readonly output: string }> {
	const ended = await runCommandToItsEnd(ENTRY_POINT, [], env);
	return { exitCode: ended.exitCode, output: [ended.stdout, ...ended.stderr].join('\n') };
}

// The run as the agent starts it: the script, from the sources, with the settings the test gives it.
export async function startRun(env: RunEnv): Promise<Run> {
	const directory = mkdtempSync(join(tmpdir(), 'ttc-tenant-setup-run-'));
	const resultsFile = join(directory, 'results.jsonl');
	const callbackPort = await findFreePort();
	const child = spawn(process.execPath, ['--import', 'tsx', ENTRY_POINT], {
		cwd: ROOT,
		env: {
			PATH: process.env['PATH'] ?? '',
			RUN_RESULTS_FILE: resultsFile,
			RUN_CALLBACK_PORT: String(callbackPort),
			...env
		},
		stdio: ['pipe', 'pipe', 'pipe']
	});

	const lines: string[] = [];
	const printed: RunEvent[] = [];
	const logged: string[] = [];
	const endsAt: number[] = [];
	let sent = 0;
	let actionsTaken = 0;
	createInterface({ input: child.stdout }).on('line', (line) => {
		lines.push(line);
		const event = eventSchema.parse(JSON.parse(line));
		printed.push(event);
		if (event.type === 'done') endsAt.push(printed.length - 1);
	});
	createInterface({ input: child.stderr }).on('line', (line) => logged.push(line));
	const closed = new Promise<number | null>((resolve) => child.on('close', resolve));
	const hasEnded = (): boolean => child.exitCode !== null || child.signalCode !== null;
	const describeOutput = (): string =>
		`The run printed: ${lines.join(' | ')}. It logged: ${logged.join(' | ')}`;

	const waitFor = async <T>(look: () => T | null, what: string): Promise<T> => {
		const deadline = Date.now() + WAIT_TIMEOUT_MS;
		for (;;) {
			const found = look();
			if (found !== null) return found;
			if (hasEnded() || Date.now() > deadline) {
				await Promise.race([closed, sleep(500)]);
				throw new Error(`The run did not ${what}. ${describeOutput()}`);
			}
			await sleep(POLL_MS);
		}
	};
	const printedBy = (ticket: number): readonly RunEvent[] => {
		const from = ticket === 1 ? 0 : (endsAt[ticket - 2] ?? -1) + 1;
		const end = endsAt[ticket - 1];
		return end === undefined ? [] : printed.slice(from, end + 1);
	};

	const send = (line: string): void => {
		child.stdin.write(`${line}\n`);
	};
	const start = (line: string): StartedCommand => {
		sent += 1;
		const ticket = sent;
		send(line);
		const action = waitFor((): RunEvent | null => {
			const found = printed.slice(actionsTaken).find(({ type }) => type === 'action');
			if (found !== undefined) {
				actionsTaken = printed.indexOf(found) + 1;
				return found;
			}
			if (endsAt.length >= ticket) {
				throw new Error(`${line} ended without opening a page. ${describeOutput()}`);
			}
			return null;
		}, `open a page for ${line}`);
		// A command that needs no page ends without one: that is no failure unless a test waits for it.
		action.catch(() => undefined);
		const done = waitFor((): CommandOutput | null => {
			if (endsAt.length < ticket) return null;
			const events = printedBy(ticket);
			return {
				events,
				results: events.filter(({ type }) => type === 'result').map(toResult)
			};
		}, `end ${line}`);
		return { action, done };
	};
	const readFile = (): string => {
		try {
			return readFileSync(resultsFile, 'utf8');
		} catch {
			return '';
		}
	};

	await waitFor(() => printed.find(({ type }) => type === 'ready') ?? null, 'get ready');
	return {
		callbackPort,
		resultsFile,
		printed,
		logged,
		command: (line) => start(line).done,
		start,
		send,
		readResults: () =>
			readFile()
				.split('\n')
				.filter((line) => line !== '')
				.map((line) => resultSchema.parse(JSON.parse(line))),
		readEverything: () => [...lines, ...logged, readFile()].join('\n'),
		end: () => {
			child.stdin.end();
			return closed;
		},
		exited: () => closed,
		stop: async () => {
			if (!hasEnded()) {
				child.kill('SIGTERM');
				const timeout = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
				await closed;
				clearTimeout(timeout);
			}
			rmSync(directory, { recursive: true, force: true });
		}
	};
}

// A result as the run printed it is the line of the results file with its type.
function toResult(event: RunEvent): RunResult {
	return resultSchema.parse(
		Object.fromEntries(Object.entries(event).filter(([key]) => key !== 'type'))
	);
}
