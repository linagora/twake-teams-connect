import { AsyncLocalStorage } from 'node:async_hooks';
import { pino, type Logger } from 'pino';

import type { LogLevel } from '../config.js';

export type { Logger } from 'pino';

// The name each service of the repository gives itself in its log lines and its error reports, as
// ADR 068 asks of a side service.
export const BRIDGE_SERVICE_NAME = 'twake-teams-connect';
export const NOTIFICATION_SERVICE_NAME = 'twake-teams-connect-notification-service';
export const PLATFORM_SERVICE_NAME = 'twake-teams-connect-platform';
export type ServiceName =
	typeof BRIDGE_SERVICE_NAME | typeof NOTIFICATION_SERVICE_NAME | typeof PLATFORM_SERVICE_NAME;

// What every line logged while a piece of work runs carries, down to the adapters it calls.
export interface LogContext {
	readonly correlationId: string;
}

const logContext = new AsyncLocalStorage<LogContext>();

export async function withLogContext<T>(context: LogContext, work: () => Promise<T>): Promise<T> {
	return logContext.run(context, work);
}

// Writes whole lines on the process's standard output or error, as the logger does: synchronously,
// and once more when the pipe is full, where `writeSync` alone keeps the part of a line that fits
// and throws EAGAIN on the next one. The destination opens when the first line comes.
export function makeLineWriter(stream: 'stdout' | 'stderr'): (line: string) => void {
	let destination: ReturnType<typeof pino.destination> | null = null;
	return (line) => {
		destination ??= pino.destination({ dest: process[stream].fd, sync: true });
		destination.write(line);
	};
}

// Lines carry ids only (room, event, transaction, outbox entry, correlation), never a body, a
// token, an email or a Matrix user id. Writes are synchronous so that the last lines survive an
// exit.
export function makeLogger(
	service: ServiceName,
	level: LogLevel,
	fd: number = process.stdout.fd
): Logger {
	return pino(
		{
			level,
			base: { service },
			timestamp: pino.stdTimeFunctions.isoTime,
			formatters: { level: (label) => ({ level: label }) },
			mixin: () => ({ ...logContext.getStore() })
		},
		pino.destination({ dest: fd, sync: true })
	);
}
