import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
// What ends a service with the tests that started it, preloaded from the root like the service.
export const END_WITH_TESTS = `./test/harness/end-with-tests.ts?startedBy=${String(process.pid)}`;
const STOP_TIMEOUT_MS = 15_000;
const LINES_BEFORE_STOP = 40;
const STDERR_LINES = 20;

// The ports of the services the tests start come from below 32768, where neither the system, for an
// outgoing connection (Linux from 32768, macOS from 49152), nor Docker, for a container's published
// port, picks one: a port the system once gave the harness went back to it when the harness closed
// it, and another Vitest worker, a connection or a container could take it before the service
// bound it, which failed with EADDRINUSE. Each worker takes its ports in turn in a slice of its own,
// from a random start, so that two runs at once on one machine seldom meet either.
const PORTS_START = 20_000;
const PORTS_PER_WORKER = 2_500;
const WORKER_SLICES = 4;
// The Vitest worker's slice, 0 to 3: vitest.config.ts runs four workers at most.
export const workerSlice = Math.max(
	0,
	(Number(process.env['VITEST_POOL_ID'] ?? '1') - 1) % WORKER_SLICES
);
// The first port above the slices of every worker, from which the platform's bridges take theirs.
export const HARNESS_PORTS_END = PORTS_START + WORKER_SLICES * PORTS_PER_WORKER;
const sliceStart = PORTS_START + workerSlice * PORTS_PER_WORKER;
let nextInSlice = Math.floor(Math.random() * PORTS_PER_WORKER);

export type ServiceEnv = Readonly<Record<string, string>>;

export interface ServiceProcess {
	// Null when the process could not start.
	readonly pid: number | null;
	readonly stdout: readonly string[];
	readonly stderr: readonly string[];
	readonly exitCode: number | null;
	// Whether the process ended, by an exit or a signal.
	hasEnded(): boolean;
	// How the process ended, for a failure's message: its exit code, or the signal that ended it
	// and whether the harness sent it, as stop does with SIGKILL once STOP_TIMEOUT_MS has passed.
	describeExit(): string;
	waitForExit(): Promise<number | null>;
	stop(): Promise<number | null>;
	// Ends the process at once, with no chance to clean up.
	kill(): void;
}

// What a service wrote last, for a failure's message: its log lines from shortly before the one
// that says it began to stop, or its last ones when it never did, then the end of its standard
// error. A service logs why it ends, and its log lines name what it was doing by ids alone.
export function findLastOutput(service: ServiceProcess, stopMessage: string): readonly string[] {
	const stopAt = service.stdout.findIndex((line) => line.includes(`"msg":"${stopMessage}"`));
	const from = (stopAt === -1 ? service.stdout.length : stopAt) - LINES_BEFORE_STOP;
	return [...service.stdout.slice(Math.max(0, from)), ...service.stderr.slice(-STDERR_LINES)];
}

// A service of the repository runs from its sources by its entry point, after the Sentry
// instrumentation beside it as in the image, with only the environment the test gives it.
export function startServiceProcess(entryPoint: string, env: ServiceEnv): ServiceProcess {
	const instrument = `./${posix.join(posix.dirname(entryPoint), 'instrument.ts')}`;
	return startFromSources(['--import', instrument, entryPoint], env);
}

// Runs a command of the repository from its sources to its end, and gives what it printed.
export async function runCommand(
	entryPoint: string,
	args: readonly string[],
	env: ServiceEnv
): Promise<string> {
	const ended = await runCommandToItsEnd(entryPoint, args, env);
	if (ended.exitCode !== 0) throw new Error(`${entryPoint} failed:\n${ended.stderr.join('\n')}`);
	return ended.stdout;
}

// How a command of the repository ended, and what it printed, whether it succeeded or not.
export interface EndedCommand {
	readonly exitCode: number | null;
	readonly stdout: string;
	readonly stderr: readonly string[];
}

export async function runCommandToItsEnd(
	entryPoint: string,
	args: readonly string[],
	env: ServiceEnv
): Promise<EndedCommand> {
	const command = startFromSources([entryPoint, ...args], env);
	const exitCode = await command.waitForExit();
	return { exitCode, stdout: `${command.stdout.join('\n')}\n`, stderr: command.stderr };
}

// What a command of the repository wrote when its output is a file rather than text, such as the
// Teams app package, with its exit code and its log lines.
export interface BinaryCommandResult {
	readonly exitCode: number | null;
	readonly stdout: Buffer;
	readonly stderr: readonly string[];
}

export async function runBinaryCommand(
	entryPoint: string,
	env: ServiceEnv
): Promise<BinaryCommandResult> {
	const child = spawnFromSources([entryPoint], env);
	const chunks: Buffer[] = [];
	const stderr: string[] = [];
	child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
	createInterface({ input: child.stderr }).on('line', (line) => stderr.push(line));
	// 'close' comes once the output streams are drained too, so no byte is missed.
	const exitCode = await new Promise<number | null>((resolve) => {
		child.on('close', (code) => resolve(code));
	});
	return { exitCode, stdout: Buffer.concat(chunks), stderr };
}

export async function findFreePort(): Promise<number> {
	for (let tried = 0; tried < PORTS_PER_WORKER; tried += 1) {
		const port = sliceStart + nextInSlice;
		nextInSlice = (nextInSlice + 1) % PORTS_PER_WORKER;
		if ((await canListenOn(port, '127.0.0.1')) && (await canListenOn(port, '0.0.0.0'))) return port;
	}
	throw new Error(`No free port from ${String(sliceStart)}, in this worker's slice`);
}

// Whether a service could listen on the port, on loopback, as the tests reach it, and on every
// address, as the services that containers reach listen.
async function canListenOn(port: number, host: string): Promise<boolean> {
	const server = createServer();
	const listening = await new Promise<boolean>((resolve) => {
		server.once('error', () => {
			resolve(false);
		});
		server.listen(port, host, () => {
			resolve(true);
		});
	});
	if (!listening) return false;
	server.close();
	await once(server, 'close');
	return true;
}

function spawnFromSources(
	args: readonly string[],
	env: ServiceEnv
): ChildProcessByStdio<null, Readable, Readable> {
	return spawn(process.execPath, ['--import', 'tsx', '--import', END_WITH_TESTS, ...args], {
		cwd: ROOT,
		env: { PATH: process.env['PATH'] ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe']
	});
}

export function startFromSources(args: readonly string[], env: ServiceEnv): ServiceProcess {
	return watchProcess(spawnFromSources(args, env));
}

// Calls a service that the harness started, and answers once the lines that it logged before its
// answer are among those of its process. They come by its output and the answer by a connection, and
// Linux often tells of a new connection first: the event loop has read both by its next turn.
export async function callService(url: string, init?: RequestInit): Promise<Response> {
	const response = await fetch(url, init);
	await setImmediate();
	return response;
}

// A process the harness started, watched as the harness watches a service: its lines, how it ended,
// and its stop, a SIGTERM and then, past STOP_TIMEOUT_MS, a SIGKILL.
export function watchProcess(child: ChildProcessByStdio<null, Readable, Readable>): ServiceProcess {
	const stdout: string[] = [];
	const stderr: string[] = [];
	createInterface({ input: child.stdout }).on('line', (line) => stdout.push(line));
	createInterface({ input: child.stderr }).on('line', (line) => stderr.push(line));
	// 'close' comes once the output streams are drained too, so no line is missed.
	const closed = new Promise<number | null>((resolve) => {
		child.on('close', (code) => resolve(code));
	});
	const sentSignals = new Set<NodeJS.Signals>();
	const send = (signal: NodeJS.Signals): void => {
		if (child.kill(signal)) sentSignals.add(signal);
	};
	return {
		pid: child.pid ?? null,
		stdout,
		stderr,
		get exitCode() {
			return child.exitCode;
		},
		hasEnded: () => child.exitCode !== null || child.signalCode !== null,
		describeExit: () => {
			const signal = child.signalCode;
			if (signal === null) return `exit code ${String(child.exitCode)}`;
			const sender = sentSignals.has(signal) ? 'the harness sent' : 'the harness did not send';
			return `exit code null, signal ${signal}, which ${sender}`;
		},
		waitForExit: () => closed,
		stop: async () => {
			if (child.exitCode !== null) return child.exitCode;
			send('SIGTERM');
			const timeout = setTimeout(() => send('SIGKILL'), STOP_TIMEOUT_MS);
			const code = await closed;
			clearTimeout(timeout);
			return code;
		},
		kill: () => send('SIGKILL')
	};
}
