import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { writeSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout as sleep } from 'node:timers/promises';

import { summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { computeBackoffMs } from '../../infra/worker.js';
import type { PlatformMetrics } from '../metrics.js';
import { makeBridgeLocks } from './locks.js';

const READINESS_POLL_MS = 500;
const READINESS_REQUEST_TIMEOUT_MS = 3_000;
// Past the bridge's own shutdown deadline, ten seconds by default.
const STOP_TIMEOUT_MS = 20_000;
// A process that exited has its output read by then, unless a process it left behind holds it
// open.
const OUTPUT_CLOSE_TIMEOUT_MS = 2_000;
// A process that exited starts again after a pause of a second at the first exit of a row, doubled
// at each other exit, five minutes at most.
const LONGEST_RESTART_PAUSE_MS = 300_000;
// An exit after a run this long starts a new row: the process ran steadily.
const STEADY_RUN_MS = 600_000;
// A bridge whose process exited this many times in a row keeps exiting.
const FAILING_EXITS = 2;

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
	// Stops its bridge, which the platform no longer starts again.
	stop(): Promise<void>;
}

export interface BridgeStatus {
	readonly running: boolean;
	// Each exit of the row came within ten minutes of its process's start.
	readonly exitsInRow: number;
	readonly failing: boolean;
}

export type BridgeSettingsFor = (ports: BridgePorts) => Record<string, string>;

// Each bridge runs as a child process of the platform, with its own settings alone: none of the
// platform's own secrets reach it (ADR 0009). A process that exits starts again by itself, with
// the settings of its bridge's last start, until its bridge stops.
export interface BridgeProcesses {
	start(bridgeId: string, settings: BridgeSettingsFor): Promise<BridgeProcess>;
	find(bridgeId: string): BridgeProcess | null;
	getStatus(bridgeId: string): BridgeStatus;
	// Stops every bridge, and starts none from then on, as the platform stops.
	stopAll(): Promise<void>;
}

export interface BridgeProcessesDeps {
	readonly command: readonly string[];
	readonly logger: Logger;
	readonly metrics: PlatformMetrics;
}

// A process the platform started, which it can end alone, its bridge left to start again.
interface StartedProcess extends Omit<BridgeProcess, 'stop'> {
	readonly startedAt: number;
	readonly end: Promise<void>;
	terminate(): Promise<void>;
}

type SupervisedProcess = StartedProcess & Pick<BridgeProcess, 'stop'>;

// A bridge the platform keeps running, from one of its starts to the next: the settings of that
// start, its last process, and that process's exits in a row.
interface Supervision {
	readonly bridgeId: string;
	readonly settings: BridgeSettingsFor;
	process: SupervisedProcess | null;
	exitsInRow: number;
	restartTimer: NodeJS.Timeout | null;
	stopped: boolean;
}

class PlatformStoppingError extends Error {
	override readonly name = 'PlatformStoppingError';

	constructor() {
		super('The platform is stopping');
	}
}

export function makeBridgeProcesses(deps: BridgeProcessesDeps): BridgeProcesses {
	const supervisions = new Map<string, Supervision>();
	// The starts and stops of a bridge run one at a time: two starts at once would each stop the
	// same process, and the platform would lose one of the two they spawn.
	const locks = makeBridgeLocks();
	let stopping = false;

	const stopSupervision = async (supervision: Supervision): Promise<void> => {
		supervision.stopped = true;
		if (supervision.restartTimer !== null) clearTimeout(supervision.restartTimer);
		supervision.restartTimer = null;
		await supervision.process?.terminate();
	};
	const stopSupervisionInTurn = (supervision: Supervision): Promise<void> =>
		locks.run(supervision.bridgeId, () => stopSupervision(supervision));
	const spawnProcess = async (supervision: Supervision): Promise<SupervisedProcess> => {
		const { bridgeId } = supervision;
		const ports = await findFreePorts();
		// A process spawned once the platform began to stop would outlive it.
		if (stopping) throw new PlatformStoppingError();
		const [executable, ...args] = deps.command;
		if (executable === undefined) throw new Error('No command runs a bridge');
		const child = spawn(executable, args, {
			env: { PATH: process.env['PATH'] ?? '', ...supervision.settings(ports) },
			stdio: ['ignore', 'pipe', 'pipe']
		});
		const started: SupervisedProcess = {
			...makeStartedProcess(bridgeId, child, ports, deps.logger),
			stop: () => stopSupervisionInTurn(supervision)
		};
		supervision.process = started;
		deps.logger.info(
			{
				bridge: bridgeId,
				pid: child.pid ?? null,
				httpPort: ports.http,
				simulatorPort: ports.simulator
			},
			'bridge process started'
		);
		restartAfterExit(supervision, started).catch((error: unknown) => {
			deps.logger.error(
				{ bridge: bridgeId, error: summarizeError(error) },
				'bridge process supervision failed'
			);
		});
		return started;
	};
	const scheduleRestart = (supervision: Supervision): void => {
		const pauseMs = computeBackoffMs(supervision.exitsInRow - 1, LONGEST_RESTART_PAUSE_MS);
		deps.logger.warn(
			{ bridge: supervision.bridgeId, exitsInRow: supervision.exitsInRow, pauseMs },
			'bridge process starting again'
		);
		supervision.restartTimer = setTimeout(() => {
			restart(supervision).catch((error: unknown) => {
				deps.logger.error(
					{ bridge: supervision.bridgeId, error: summarizeError(error) },
					'bridge process supervision failed'
				);
			});
		}, pauseMs);
	};
	const restart = (supervision: Supervision): Promise<void> =>
		locks.run(supervision.bridgeId, async () => {
			supervision.restartTimer = null;
			if (stopping || supervision.stopped) return;
			deps.metrics.bridgeRestarts.inc({ bridge: supervision.bridgeId });
			try {
				await spawnProcess(supervision);
			} catch (error: unknown) {
				if (error instanceof PlatformStoppingError) return;
				deps.logger.error(
					{ bridge: supervision.bridgeId, error: summarizeError(error) },
					'bridge process failed to start again'
				);
				supervision.exitsInRow += 1;
				scheduleRestart(supervision);
			}
		});
	const restartAfterExit = async (
		supervision: Supervision,
		started: StartedProcess
	): Promise<void> => {
		await started.end;
		if (stopping || supervision.stopped) return;
		supervision.exitsInRow = hasRunSteadily(started) ? 1 : supervision.exitsInRow + 1;
		scheduleRestart(supervision);
	};

	return {
		start: (bridgeId, settings) =>
			locks.run(bridgeId, async () => {
				if (stopping) throw new PlatformStoppingError();
				const previous = supervisions.get(bridgeId);
				const supervision: Supervision = {
					bridgeId,
					settings,
					process: null,
					exitsInRow: 0,
					restartTimer: null,
					stopped: false
				};
				// Set before any wait, so that a stop of every bridge meanwhile finds it.
				supervisions.set(bridgeId, supervision);
				if (previous !== undefined) await stopSupervision(previous);
				return spawnProcess(supervision);
			}),
		find: (bridgeId) => supervisions.get(bridgeId)?.process ?? null,
		getStatus: (bridgeId) => {
			const supervision = supervisions.get(bridgeId) ?? null;
			const started = supervision?.process ?? null;
			const running = started?.isRunning() ?? false;
			const steady = started !== null && running && hasRunSteadily(started);
			const exitsInRow = supervision === null || steady ? 0 : supervision.exitsInRow;
			return { running, exitsInRow, failing: exitsInRow >= FAILING_EXITS };
		},
		stopAll: async () => {
			stopping = true;
			await Promise.all([...supervisions.values()].map(stopSupervisionInTurn));
		}
	};
}

function hasRunSteadily(started: StartedProcess): boolean {
	return Date.now() - started.startedAt >= STEADY_RUN_MS;
}

function makeStartedProcess(
	bridgeId: string,
	child: ChildProcess,
	ports: BridgePorts,
	logger: Logger
): StartedProcess {
	forwardOutput(bridgeId, child, logger);
	const startedAt = Date.now();
	let ended = false;
	const markEnded = async (): Promise<void> => {
		await waitForEnd(bridgeId, child, logger);
		ended = true;
	};
	const end = markEnded();
	const isRunning = (): boolean => !ended;
	return {
		ports,
		startedAt,
		end,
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
		terminate: async () => {
			if (!isRunning()) return;
			child.kill('SIGTERM');
			const timer = setTimeout(() => child.kill('SIGKILL'), STOP_TIMEOUT_MS);
			await end;
			clearTimeout(timer);
		}
	};
}

// A process ends once it exited and the platform read its output, the lines its stop writes
// included. A command that cannot start, missing or not executable, ends with 'error' instead.
function waitForEnd(bridgeId: string, child: ChildProcess, logger: Logger): Promise<void> {
	return new Promise<void>((resolve) => {
		let settled = false;
		let outputTimer: NodeJS.Timeout | null = null;
		const settle = (): boolean => {
			if (settled) return false;
			settled = true;
			if (outputTimer !== null) clearTimeout(outputTimer);
			resolve();
			return true;
		};
		const endExited = (exitCode: number | null, signal: NodeJS.Signals | null): void => {
			if (settle()) logger.info({ bridge: bridgeId, exitCode, signal }, 'bridge process ended');
		};
		child.once('exit', (exitCode, signal) => {
			outputTimer = setTimeout(() => endExited(exitCode, signal), OUTPUT_CLOSE_TIMEOUT_MS);
		});
		child.once('close', endExited);
		child.once('error', (error) => {
			if (settle()) {
				logger.error({ bridge: bridgeId, code: readCode(error) }, 'bridge process failed to start');
			}
		});
	});
}

// A bridge writes its log lines on its standard output, carrying ids only: each reaches the
// platform's with the bridge's id. A line that is not a log line stays out of the platform's,
// which a warning says without its text. Its standard error, where Node writes what ends a process
// abruptly, goes to the platform's as it came, after the bridge's id, so that a crash's trace
// names its bridge.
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
			writeSync(process.stderr.fd, `[bridge ${bridgeId}] ${line}\n`);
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
