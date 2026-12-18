import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { writeSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

import type { Logger } from '../../infra/logger.js';
import { makeBridgeLocks } from './locks.js';

const READINESS_POLL_MS = 500;
const READINESS_REQUEST_TIMEOUT_MS = 3_000;
// Past the bridge's own shutdown deadline, ten seconds by default.
const STOP_TIMEOUT_MS = 20_000;

// The ports a bridge listens on, on loopback: only the platform reaches it.
export interface BridgePorts {
	readonly http: number;
	readonly metrics: number;
	readonly simulator: number;
}

export type Readiness = 'ready' | 'exited' | 'timeout';

export interface BridgeProcess {
	readonly ports: BridgePorts;
	isRunning(): boolean;
	waitUntilReady(timeoutMs: number): Promise<Readiness>;
	stop(): Promise<void>;
}

export type BridgeSettingsFor = (ports: BridgePorts) => Record<string, string>;

// Each bridge runs as a child process of the platform, with its own settings alone: none of the
// platform's own secrets reach it (ADR 0009).
export interface BridgeProcesses {
	start(bridgeId: string, settings: BridgeSettingsFor): Promise<BridgeProcess>;
	find(bridgeId: string): BridgeProcess | null;
	stopAll(): Promise<void>;
}

export interface BridgeProcessesDeps {
	readonly command: readonly string[];
	readonly logger: Logger;
}

export function makeBridgeProcesses(deps: BridgeProcessesDeps): BridgeProcesses {
	const running = new Map<string, BridgeProcess>();
	// Two starts of a bridge at once would each stop the same process, and the platform would lose
	// one of the two they spawn.
	const starts = makeBridgeLocks();
	return {
		start: (bridgeId, settings) =>
			starts.run(bridgeId, async () => {
				await running.get(bridgeId)?.stop();
				const ports = await findFreePorts();
				const [executable, ...args] = deps.command;
				if (executable === undefined) throw new Error('No command runs a bridge');
				const child = spawn(executable, args, {
					env: { PATH: process.env['PATH'] ?? '', ...settings(ports) },
					stdio: ['ignore', 'pipe', 'pipe']
				});
				const bridge = makeBridgeProcess(bridgeId, child, ports, deps.logger, () => {
					if (running.get(bridgeId) === bridge) running.delete(bridgeId);
				});
				running.set(bridgeId, bridge);
				deps.logger.info(
					{ bridge: bridgeId, httpPort: ports.http, simulatorPort: ports.simulator },
					'bridge process started'
				);
				return bridge;
			}),
		find: (bridgeId) => running.get(bridgeId) ?? null,
		stopAll: async () => {
			await Promise.all([...running.values()].map((bridge) => bridge.stop()));
		}
	};
}

function makeBridgeProcess(
	bridgeId: string,
	child: ChildProcess,
	ports: BridgePorts,
	logger: Logger,
	onEnd: () => void
): BridgeProcess {
	forwardOutput(bridgeId, child, logger);
	let ended = false;
	// A command that cannot start, missing or not executable, ends with 'error' and no 'exit'.
	const end = new Promise<void>((resolve) => {
		child.once('exit', (exitCode, signal) => {
			logger.info({ bridge: bridgeId, exitCode, signal }, 'bridge process ended');
			resolve();
		});
		child.once('error', (error) => {
			logger.error({ bridge: bridgeId, code: readCode(error) }, 'bridge process failed to start');
			resolve();
		});
	});
	const onEnded = async (): Promise<void> => {
		await end;
		ended = true;
		onEnd();
	};
	void onEnded();
	const isRunning = (): boolean => !ended;
	return {
		ports,
		isRunning,
		waitUntilReady: async (timeoutMs) => {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				if (!isRunning()) return 'exited';
				if (await isReady(ports.http)) return 'ready';
				await Promise.race([sleep(READINESS_POLL_MS), end]);
			}
			return 'timeout';
		},
		stop: async () => {
			if (!isRunning()) return;
			child.kill('SIGTERM');
			const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
			await end;
			clearTimeout(timer);
		}
	};
}

// A bridge writes its log lines on its standard output, carrying ids only: each reaches the
// platform's with the bridge's id. A line that is not a log line stays out of the platform's,
// which a warning says without its text. Its standard error, where Node writes what ends a process
// abruptly, goes to the platform's as it is, as a bridge of its own would write it.
function forwardOutput(bridgeId: string, child: ChildProcess, logger: Logger): void {
	if (child.stdout !== null) {
		createInterface({ input: child.stdout }).on('line', (line) => {
			const parsed = parseLogLine(line);
			if (parsed === null)
				logger.warn({ bridge: bridgeId }, 'bridge wrote a line that is no log line');
			else writeSync(process.stdout.fd, `${JSON.stringify({ ...parsed, bridge: bridgeId })}\n`);
		});
	}
	if (child.stderr !== null) {
		createInterface({ input: child.stderr }).on('line', (line) => {
			writeSync(process.stderr.fd, `${line}\n`);
		});
	}
}

function parseLogLine(line: string): Readonly<Record<string, unknown>> | null {
	try {
		const value: unknown = JSON.parse(line);
		return isRecord(value) ? value : null;
	} catch {
		return null;
	}
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readCode(error: unknown): string | null {
	return isRecord(error) && typeof error['code'] === 'string' ? error['code'] : null;
}

async function isReady(httpPort: number): Promise<boolean> {
	try {
		const answer = await fetch(`http://127.0.0.1:${httpPort}/health/ready`, {
			signal: AbortSignal.timeout(READINESS_REQUEST_TIMEOUT_MS)
		});
		return answer.ok;
	} catch {
		return false;
	}
}

// Three free ports, held open together until all three are known, so that they differ.
async function findFreePorts(): Promise<BridgePorts> {
	const servers: Server[] = [];
	try {
		const ports: number[] = [];
		for (let index = 0; index < 3; index += 1) {
			const server = createServer();
			servers.push(server);
			server.listen(0, '127.0.0.1');
			await once(server, 'listening');
			const address = server.address();
			if (address === null || typeof address === 'string') throw new Error('No port was assigned');
			ports.push(address.port);
		}
		const [http, metrics, simulator] = ports;
		if (http === undefined || metrics === undefined || simulator === undefined) {
			throw new Error('No port was assigned');
		}
		return { http, metrics, simulator };
	} finally {
		await Promise.all(
			servers.map(async (server) => {
				server.close();
				await once(server, 'close');
			})
		);
	}
}
