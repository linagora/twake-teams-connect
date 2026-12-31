import { spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

import { summarizeError } from '../../infra/errors.js';
import { PORT_IN_USE_EXIT_CODE } from '../../infra/exit-codes.js';
import { BRIDGE_SERVICE_NAME, makeLineWriter, type Logger } from '../../infra/logger.js';
import { computeBackoffMs } from '../../infra/worker.js';
import type { PlatformMetrics } from '../metrics.js';
import { makeBridgeLocks } from './locks.js';
import { LONGEST_LINE_BYTES, readLines } from './output-lines.js';
import { makeBridgePortPool, type BridgePorts, type PortRange } from './ports.js';
import { isProbePassing } from './probes.js';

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
// A process that found one of its ports in use starts again at once on other ports, this many times
// in a row at most, without counting among its bridge's exits in a row; then it starts again as
// after any other exit.
const PORT_IN_USE_RESTARTS = 5;
// A process whose live probe fails this many times in a row is stuck, as the kubelet has it for a
// bridge that runs alone.
const STUCK_FAILURES = 3;
const LIVE_REQUEST_TIMEOUT_MS = 5_000;
// Any process of the same user, another bridge included, may send the signal that opens Node's
// debugger, which gives away the settings of the process it opens in (ADR 0015).
const NO_DEBUGGER = '--disable-sigusr1';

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
// the settings of its bridge's last start, until its bridge stops. One that is stuck is ended, and
// starts again the same way.
export interface BridgeProcesses {
	start(bridgeId: string, settings: BridgeSettingsFor): Promise<BridgeProcess>;
	find(bridgeId: string): BridgeProcess | null;
	// Every bridge it keeps running, by id, with its last process, or null before its first.
	list(): ReadonlyMap<string, BridgeProcess | null>;
	getStatus(bridgeId: string): BridgeStatus;
	// Stops every bridge, and starts none from then on, as the platform stops.
	stopAll(): Promise<void>;
}

export interface BridgeProcessesDeps {
	readonly command: readonly string[];
	readonly logger: Logger;
	readonly metrics: PlatformMetrics;
	readonly portRange: PortRange;
	// How often each process is asked its live probe.
	readonly liveCheckMs: number;
	// How long a process may take to be live for the first time.
	readonly startTimeoutMs: number;
}

// A process the platform started, which it can end alone, its bridge left to start again.
interface StartedProcess extends Omit<BridgeProcess, 'stop'> {
	readonly startedAt: number;
	readonly end: Promise<void>;
	// Whether it exited because one of its ports was in use when it listened.
	hasExitedForPortInUse(): boolean;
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
	// The restarts in a row of processes that found a port in use.
	portInUseRestarts: number;
	restartTimer: NodeJS.Timeout | null;
	stopped: boolean;
}

// A start that the platform refuses once it began to stop: the creation, the change or the deletion
// that asked for it fails at its step with this reason, and waits to be asked again.
export class PlatformStoppingError extends Error {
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
	const portPool = makeBridgePortPool(deps.portRange);
	let stopping = false;

	const stopSupervision = async (supervision: Supervision): Promise<void> => {
		supervision.stopped = true;
		if (supervision.restartTimer !== null) clearTimeout(supervision.restartTimer);
		supervision.restartTimer = null;
		await supervision.process?.terminate();
	};
	const stopSupervisionInTurn = (supervision: Supervision): Promise<void> =>
		locks.run(supervision.bridgeId, () => stopSupervision(supervision));
	// The process the supervisor started after this one, or null when none came before the deadline
	// or the bridge stopped.
	const waitForNextProcess = async (
		supervision: Supervision,
		previous: SupervisedProcess,
		deadline: number
	): Promise<SupervisedProcess | null> => {
		while (Date.now() < deadline && !stopping && !supervision.stopped) {
			const current = supervision.process;
			if (current !== null && current !== previous) return current;
			await sleep(READINESS_POLL_MS);
		}
		return null;
	};
	const spawnProcess = async (supervision: Supervision): Promise<SupervisedProcess> => {
		const { bridgeId } = supervision;
		// A process spawned once the platform began to stop would outlive it.
		if (stopping) throw new PlatformStoppingError();
		const [executable, ...args] = deps.command;
		if (executable === undefined) throw new Error('No command runs a bridge');
		const assigned = portPool.take();
		if (assigned === null) throw new Error('The range of the bridges’ ports has no three left');
		let child: ChildProcess;
		try {
			const settings = supervision.settings(assigned);
			child = spawn(executable, args, {
				env: {
					PATH: process.env['PATH'] ?? '',
					...settings,
					NODE_OPTIONS: `${settings['NODE_OPTIONS'] ?? ''} ${NO_DEBUGGER}`.trim()
				},
				stdio: ['ignore', 'pipe', 'pipe']
			});
		} catch (error: unknown) {
			portPool.release(assigned);
			throw error;
		}
		const spawned = makeStartedProcess(bridgeId, child, assigned, deps.logger, () => {
			portPool.release(assigned);
		});
		const started: SupervisedProcess = {
			...spawned,
			stop: () => stopSupervisionInTurn(supervision),
			// A wait for a process that found a port in use goes on with the process the supervisor
			// starts at once on other ports, so that a creation or a change does not fail for it.
			waitUntilReady: async (timeoutMs) => {
				const deadline = Date.now() + timeoutMs;
				const readiness = await spawned.waitUntilReady(timeoutMs);
				if (readiness !== 'exited' || !spawned.hasExitedForPortInUse()) return readiness;
				const next = await waitForNextProcess(supervision, started, deadline);
				return next === null ? 'exited' : next.waitUntilReady(Math.max(0, deadline - Date.now()));
			}
		};
		supervision.process = started;
		deps.logger.info(
			{
				bridge: bridgeId,
				pid: child.pid ?? null,
				httpPort: assigned.http,
				metricsPort: assigned.metrics,
				simulatorPort: assigned.simulator
			},
			'bridge process started'
		);
		for (const watch of [
			restartAfterExit(supervision, started),
			endOnceStuck(supervision, started)
		]) {
			watch.catch((error: unknown) => {
				deps.logger.error(
					{ bridge: bridgeId, error: summarizeError(error) },
					'bridge process supervision failed'
				);
			});
		}
		return started;
	};
	const endOnceStuck = async (supervision: Supervision, started: StartedProcess): Promise<void> => {
		const startDeadline = Date.now() + deps.startTimeoutMs;
		let starting = true;
		let failures = 0;
		while (failures < STUCK_FAILURES) {
			await Promise.race([sleep(deps.liveCheckMs, null, { ref: false }), started.end]);
			if (!started.isRunning()) return;
			const live = await isProbePassing(started.ports.http, 'live', LIVE_REQUEST_TIMEOUT_MS);
			starting &&= !live && Date.now() < startDeadline;
			failures = live || starting ? 0 : failures + 1;
		}
		if (stopping || supervision.stopped) return;
		deps.logger.error({ bridge: supervision.bridgeId }, 'bridge process stuck, ending it');
		await started.terminate();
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
		if (started.hasExitedForPortInUse() && supervision.portInUseRestarts < PORT_IN_USE_RESTARTS) {
			supervision.portInUseRestarts += 1;
			deps.logger.warn(
				{ bridge: supervision.bridgeId, portInUseRestarts: supervision.portInUseRestarts },
				'bridge process found a port in use, starting again on other ports'
			);
			await restart(supervision);
			return;
		}
		supervision.portInUseRestarts = 0;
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
					portInUseRestarts: 0,
					restartTimer: null,
					stopped: false
				};
				// Set before any wait, so that a stop of every bridge meanwhile finds it.
				supervisions.set(bridgeId, supervision);
				if (previous !== undefined) await stopSupervision(previous);
				return spawnProcess(supervision);
			}),
		find: (bridgeId) => supervisions.get(bridgeId)?.process ?? null,
		list: () =>
			new Map(
				[...supervisions.values()]
					.filter((supervision) => !supervision.stopped)
					.map((supervision) => [supervision.bridgeId, supervision.process])
			),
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

// onEnded runs once the process ended, before anything that waits for its end.
function makeStartedProcess(
	bridgeId: string,
	child: ChildProcess,
	ports: BridgePorts,
	logger: Logger,
	onEnded: () => void
): StartedProcess {
	forwardOutput(bridgeId, child, logger);
	const startedAt = Date.now();
	let ended = false;
	let exitCode: number | null = null;
	child.once('exit', (code) => {
		exitCode = code;
	});
	const markEnded = async (): Promise<void> => {
		await waitForEnd(bridgeId, child, logger);
		ended = true;
		onEnded();
	};
	const end = markEnded();
	const isRunning = (): boolean => !ended;
	return {
		ports,
		startedAt,
		end,
		isRunning,
		hasExitedForPortInUse: () => exitCode === PORT_IN_USE_EXIT_CODE,
		waitUntilReady: async (timeoutMs) => {
			const deadline = Date.now() + timeoutMs;
			while (Date.now() < deadline) {
				if (!isRunning()) return 'exited';
				if (await isProbePassing(ports.http, 'ready', READINESS_REQUEST_TIMEOUT_MS)) return 'ready';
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

const writeOutputLine = makeLineWriter('stdout');
const writeErrorLine = makeLineWriter('stderr');

// A bridge writes its log lines on its standard output, carrying ids only: each reaches the
// platform's with the bridge's id as `bridge` and the bridge's name as `service`, whatever the
// line says of them, so that no line passes for the platform's. A line that is not a log line
// stays out of the platform's, which a warning says without its text, and so does a line longer
// than LONGEST_LINE_BYTES, of which the platform holds nothing. Its standard error, where Node
// writes what ends a process abruptly, goes to the platform's as it came, after the bridge's id,
// so that a crash's trace names its bridge.
function forwardOutput(bridgeId: string, child: ChildProcess, logger: Logger): void {
	const warnOfLongLine = (): void => {
		logger.warn({ bridge: bridgeId }, 'bridge wrote a line longer than the platform keeps');
	};
	if (child.stdout !== null) {
		readLines(child.stdout, LONGEST_LINE_BYTES, {
			onLine: (line) => {
				const parsed = parseLogLine(line);
				if (parsed === null) {
					logger.warn({ bridge: bridgeId }, 'bridge wrote a line that is no log line');
				} else {
					const forwarded = { ...parsed, service: BRIDGE_SERVICE_NAME, bridge: bridgeId };
					writeOutputLine(`${JSON.stringify(forwarded)}\n`);
				}
			},
			onLongLine: warnOfLongLine
		});
	}
	if (child.stderr !== null) {
		readLines(child.stderr, LONGEST_LINE_BYTES, {
			onLine: (line) => {
				writeErrorLine(`[bridge ${bridgeId}] ${line}\n`);
			},
			onLongLine: warnOfLongLine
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
