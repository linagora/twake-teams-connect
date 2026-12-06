import { AsyncLocalStorage } from 'node:async_hooks';
import { pino, type Logger } from 'pino';

import type { LogLevel } from '../config.js';

export type { Logger } from 'pino';

export const SERVICE_NAME = 'twake-teams-connect';

// What every line logged while a piece of work runs carries, down to the adapters it calls.
export interface LogContext {
	readonly correlationId: string;
}

const logContext = new AsyncLocalStorage<LogContext>();

export async function withLogContext(
	context: LogContext,
	work: () => Promise<void>
): Promise<void> {
	await logContext.run(context, work);
}

// Lines carry ids only (room, event, transaction, outbox entry, correlation), never a body, a
// token, an email or a Matrix user id. Writes are synchronous so that the last lines survive an
// exit.
export function makeLogger(level: LogLevel, fd: number = process.stdout.fd): Logger {
	return pino(
		{
			level,
			base: { service: SERVICE_NAME },
			timestamp: pino.stdTimeFunctions.isoTime,
			formatters: { level: (label) => ({ level: label }) },
			mixin: () => ({ ...logContext.getStore() })
		},
		pino.destination({ dest: fd, sync: true })
	);
}
