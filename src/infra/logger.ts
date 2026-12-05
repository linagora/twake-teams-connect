import { pino, type Logger } from 'pino';

import type { LogLevel } from '../config.js';

export type { Logger } from 'pino';

export const SERVICE_NAME = 'twake-teams-connect';

// Lines carry ids only (room, event, transaction, outbox entry), never a body, a token, an email
// or a Matrix user id. Writes are synchronous so that the last lines survive an exit.
export function makeLogger(level: LogLevel, fd: number = process.stdout.fd): Logger {
	return pino(
		{
			level,
			base: { service: SERVICE_NAME },
			timestamp: pino.stdTimeFunctions.isoTime,
			formatters: { level: (label) => ({ level: label }) }
		},
		pino.destination({ dest: fd, sync: true })
	);
}
