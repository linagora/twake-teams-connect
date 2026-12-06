import * as Sentry from '@sentry/node';

import type { Logger } from './logger.js';

// How many causes a summary follows: drizzle wraps the database's error, which holds the code.
const MAX_CAUSES = 2;

// What a log line or an error report may say about an error: its kind and codes, and its cause's.
// Messages stay out, since the homeserver's and the database's carry user ids and values.
export interface ErrorSummary {
	readonly type: string;
	readonly code: string | null;
	readonly status: number | null;
	readonly errcode: string | null;
	readonly cause: ErrorSummary | null;
}

export type LogIds = Readonly<Record<string, string | number>>;

export function summarizeError(error: unknown): ErrorSummary {
	return summarize(error, MAX_CAUSES);
}

export function reportError(logger: Logger, error: unknown, ids: LogIds, message: string): void {
	const summary = summarizeError(error);
	logger.error({ ...ids, error: summary }, message);
	// Sentry drops an event equal to the one before, and a database failure looks the same in
	// every operation: the message sets the operations apart, in grouping too, so each one reports.
	Sentry.captureException(error, {
		tags: ids,
		fingerprint: ['{{ default }}', message],
		contexts: { error: { ...summary } }
	});
}

function summarize(error: unknown, causesLeft: number): ErrorSummary {
	const code = readField(error, 'code');
	const status = readField(error, 'statusCode');
	const errcode = readField(error, 'errcode');
	const cause = readField(error, 'cause');
	return {
		type: error instanceof Error ? error.name : typeof error,
		code: typeof code === 'string' ? code : null,
		status: typeof status === 'number' ? status : null,
		errcode: typeof errcode === 'string' ? errcode : null,
		cause:
			cause === null || cause === undefined || causesLeft === 0
				? null
				: summarize(cause, causesLeft - 1)
	};
}

function readField(error: unknown, key: string): unknown {
	return typeof error === 'object' && error !== null && key in error
		? Reflect.get(error, key)
		: null;
}
