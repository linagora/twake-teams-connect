import { reportError } from '../../infra/errors.js';
import { makeWorker, type Worker } from '../../infra/worker.js';
import { startBridge, type BridgeRunnerDeps } from './creation.js';
import { PlatformStoppingError } from './processes.js';
import { findBridge, listBridgesIn } from './store.js';

const STARTS_LOCK = 'twake-teams-connect:platform-bridge-starts';
const PASS_INTERVAL_MS = 30_000;
// A pass reads the platform's database alone, and no probe reads whether it is stuck.
const STUCK_AFTER_MS = 60_000;

// Starts the running bridges that have no process: all of them as the platform starts, each on its
// own, with the settings saved last. From then on, it starts again one whose start failed before
// its process ran, as when Postgres has no connection left for it: nothing else would before the
// bridge's next change or the platform's next start.
export function makeBridgeStarts(deps: BridgeRunnerDeps): Worker {
	// The bridges whose start waits for its turn, or runs: the next pass leaves them alone.
	const starting = new Set<string>();

	// A process that exited counts: its supervision starts it again.
	const hasProcess = (id: string): boolean => (deps.processes.list().get(id) ?? null) !== null;
	const startInTurn = (id: string): Promise<void> =>
		deps.locks.run(id, async () => {
			// The work that had its turn before may have started the bridge, or changed its state.
			if (hasProcess(id)) return;
			const bridge = await findBridge(deps.database, id);
			if (bridge?.state === 'running') await startBridge(deps, bridge);
		});
	const startAndForget = (id: string): void => {
		starting.add(id);
		startInTurn(id)
			.catch((error: unknown) => {
				if (error instanceof PlatformStoppingError) return;
				reportError(deps.logger, error, { bridge: id }, 'bridge failed to start');
			})
			.finally(() => starting.delete(id));
	};

	return makeWorker({
		database: deps.database,
		logger: deps.logger,
		lock: STARTS_LOCK,
		pollIntervalMs: PASS_INTERVAL_MS,
		stuckAfterMs: STUCK_AFTER_MS,
		failureMessage: 'bridges to start not read',
		runPass: async () => {
			for (const { id } of await listBridgesIn(deps.database, 'running')) {
				if (!hasProcess(id) && !starting.has(id)) startAndForget(id);
			}
		}
	});
}
