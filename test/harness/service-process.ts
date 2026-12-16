import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { posix } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const STOP_TIMEOUT_MS = 15_000;

export type ServiceEnv = Readonly<Record<string, string>>;

export interface ServiceProcess {
	readonly stdout: readonly string[];
	readonly stderr: readonly string[];
	readonly exitCode: number | null;
	waitForExit(): Promise<number | null>;
	stop(): Promise<number | null>;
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
	const command = startFromSources([entryPoint, ...args], env);
	const exitCode = await command.waitForExit();
	if (exitCode !== 0) throw new Error(`${entryPoint} failed:\n${command.stderr.join('\n')}`);
	return `${command.stdout.join('\n')}\n`;
}

export async function findFreePort(): Promise<number> {
	const server = createServer();
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	server.close();
	await once(server, 'close');
	if (address === null || typeof address === 'string') throw new Error('No port was assigned');
	return address.port;
}

function startFromSources(args: readonly string[], env: ServiceEnv): ServiceProcess {
	const child = spawn(process.execPath, ['--import', 'tsx', ...args], {
		cwd: ROOT,
		env: { PATH: process.env['PATH'] ?? '', ...env },
		stdio: ['ignore', 'pipe', 'pipe']
	});
	const stdout: string[] = [];
	const stderr: string[] = [];
	createInterface({ input: child.stdout }).on('line', (line) => stdout.push(line));
	createInterface({ input: child.stderr }).on('line', (line) => stderr.push(line));
	// 'close' comes once the output streams are drained too, so no line is missed.
	const closed = new Promise<number | null>((resolve) => {
		child.on('close', (code) => resolve(code));
	});
	return {
		stdout,
		stderr,
		get exitCode() {
			return child.exitCode;
		},
		waitForExit: () => closed,
		stop: async () => {
			if (child.exitCode !== null) return child.exitCode;
			child.kill('SIGTERM');
			const timeout = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
			const code = await closed;
			clearTimeout(timeout);
			return code;
		}
	};
}
