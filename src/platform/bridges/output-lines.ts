import type { Readable } from 'node:stream';

// A log line carries ids and a few words: the longest one a bridge writes is an error with its
// stack, a few thousand bytes.
export const LONGEST_LINE_BYTES = 65_536;

const LINE_END = 0x0a;
const CARRIAGE_RETURN = '\r';

export interface LineHandlers {
	// A line that is no longer than the cap, without its line end.
	onLine(line: string): void;
	// A line longer than the cap, once as soon as it is: nothing of it is kept or given.
	onLongLine(): void;
}

// Reads a stream line by line like readline does, but holds no more than `maxBytes` of a line,
// the rest of a longer one being dropped as it comes in: whoever writes the stream cannot make
// the platform hold more by writing a line that never ends.
export function readLines(input: Readable, maxBytes: number, handlers: LineHandlers): void {
	let pieces: Buffer[] = [];
	let heldBytes = 0;
	let skipping = false;
	const finishLine = (): void => {
		const line = Buffer.concat(pieces).toString('utf8');
		pieces = [];
		heldBytes = 0;
		handlers.onLine(line.endsWith(CARRIAGE_RETURN) ? line.slice(0, -1) : line);
	};
	input.on('data', (chunk: Buffer | string) => {
		let rest = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
		while (rest.length > 0) {
			const end = rest.indexOf(LINE_END);
			const piece = end === -1 ? rest : rest.subarray(0, end);
			if (!skipping) {
				if (heldBytes + piece.length > maxBytes) {
					pieces = [];
					heldBytes = 0;
					skipping = true;
					handlers.onLongLine();
				} else {
					pieces.push(piece);
					heldBytes += piece.length;
				}
			}
			if (end === -1) return;
			if (skipping) skipping = false;
			else finishLine();
			rest = rest.subarray(end + 1);
		}
	});
	// A last line that its writer did not end is a line too.
	input.on('end', () => {
		if (!skipping && heldBytes > 0) finishLine();
	});
}
