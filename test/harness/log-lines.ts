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
	return waitForLogLineBy(stack, 'messageId', messageId, message, nth);
}

// The bridge's log line with this message by the Matrix event's id, once it came.
export async function waitForEventLogLine(
	stack: Stack,
	eventId: string,
	message: string
): Promise<LogLine> {
	return waitForLogLineBy(stack, 'eventId', eventId, message, 1);
}

// The bridge's log line with this message by the room's id, once it came.
export async function waitForRoomLogLine(
	stack: Stack,
	roomId: string,
	message: string
): Promise<LogLine> {
	return waitForLogLineBy(stack, 'roomId', roomId, message, 1);
}

// The bridge's nth log line with this message whose field holds the id, once it came.
async function waitForLogLineBy(
	stack: Stack,
	field: LogLineIdField,
	id: string,
	message: string,
	nth: number
): Promise<LogLine> {
	return waitForValue(
		async () => findLogLines(stack, field, id, message)[nth - 1] ?? null,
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
		const lines = findLogLines(stack, 'messageId', messageId, message);
		return lines.length >= expected ? lines : null;
	}, `${expected} log line(s) ${message}`);
}

// The ids a bridge's log line carries.
type LogLineIdField = 'messageId' | 'eventId' | 'roomId';

// The bridge's log lines so far with this message whose field holds the id.
export function findLogLines(
	stack: Stack,
	field: LogLineIdField,
	id: string,
	message: string
): LogLine[] {
	return parseLogLines(stack.bridge.process).filter(
		(line) => line[field] === id && line['msg'] === message
	);
}

// When pino stamped the bridge's log line.
export function computeLogTimeMs(line: LogLine): number {
	return typeof line['time'] === 'string' ? Date.parse(line['time']) : Number.NaN;
}
