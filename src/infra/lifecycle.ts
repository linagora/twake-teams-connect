import { summarizeError } from './errors.js';
import type { Logger } from './logger.js';

export interface ShutdownStep {
	readonly name: string;
	readonly run: () => Promise<void>;
}

export interface ShutdownOptions {
	// The service that stops, as its log lines name it.
	readonly service: string;
	readonly logger: Logger;
	readonly deadlineMs: number;
	readonly onStart: () => void;
	readonly steps: readonly ShutdownStep[];
}

// On SIGTERM or SIGINT, readiness turns false, then each step runs in order. A deadline forces
// exit 1 when a step hangs, and names that step.
export function installShutdown(options: ShutdownOptions): void {
	let started = false;
	const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
		if (started) return;
		started = true;
		const { logger } = options;
		logger.info({ signal }, `${options.service} stopping`);
		options.onStart();
		let runningStep: string | null = null;
		const deadline = setTimeout(() => {
			logger.error(
				{ deadlineMs: options.deadlineMs, step: runningStep },
				'shutdown deadline passed'
			);
			process.exit(1);
		}, options.deadlineMs);
		let exitCode = 0;
		for (const step of options.steps) {
			runningStep = step.name;
			logger.info({ step: step.name }, 'shutdown step started');
			try {
				await step.run();
			} catch (error: unknown) {
				logger.error({ step: step.name, error: summarizeError(error) }, 'shutdown step failed');
				exitCode = 1;
			}
		}
		clearTimeout(deadline);
		logger.info({ exitCode }, `${options.service} stopped`);
		process.exit(exitCode);
	};
	for (const signal of ['SIGTERM', 'SIGINT'] as const) {
		process.once(signal, (received) => {
			shutdown(received).catch((error: unknown) => {
				options.logger.fatal({ error: summarizeError(error) }, 'shutdown failed');
				process.exit(1);
			});
		});
	}
}
