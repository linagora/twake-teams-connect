import { parseLogLines, type LogLine } from './log-guard.js';
import type { Stack } from './stack.js';
import { waitForValue } from './wait.js';

// The bridge's nth log line with this message by the Teams message's id, once it came.
export async function waitForLogLine(
	stack: Stack,
	messageId: string,
	message: string,
	nth = 1
): Promise<LogLine> {
	return waitForValue(
		async () =>
			parseLogLines(stack.bridge.process).filter(
				(line) => line['messageId'] === messageId && line['msg'] === message
			)[nth - 1] ?? null,
		`the log line ${message}`
	);
}

// The bridge's log line with this message by the Matrix event's id, once it came.
export async function waitForEventLogLine(
	stack: Stack,
	eventId: string,
	message: string
): Promise<LogLine> {
	return waitForValue(
		async () =>
			parseLogLines(stack.bridge.process).find(
				(line) => line['eventId'] === eventId && line['msg'] === message
			) ?? null,
		`the log line ${message}`
	);
}

// The bridge's log lines with this message by the Teams message's id, once there are as many.
export async function waitForLogLines(
	stack: Stack,
	messageId: string,
	message: string,
	expected: number
): Promise<LogLine[]> {
	return waitForValue(async () => {
		const lines = parseLogLines(stack.bridge.process).filter(
			(line) => line['messageId'] === messageId && line['msg'] === message
		);
		return lines.length >= expected ? lines : null;
	}, `${expected} log line(s) ${message}`);
}

// When pino stamped the bridge's log line.
export function computeLogTimeMs(line: LogLine): number {
	return typeof line['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
}
