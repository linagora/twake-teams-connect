import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import { readLines } from '../src/platform/bridges/output-lines.js';

const CAP = 16;

interface Read {
	readonly lines: readonly string[];
	readonly longLines: number;
}

async function readChunks(chunks: readonly (string | Buffer)[], cap: number = CAP): Promise<Read> {
	const input = new PassThrough();
	const lines: string[] = [];
	let longLines = 0;
	readLines(input, cap, {
		onLine: (line) => lines.push(line),
		onLongLine: () => {
			longLines += 1;
		}
	});
	for (const chunk of chunks) input.write(chunk);
	input.end();
	await once(input, 'end');
	return { lines, longLines };
}

describe("the lines that the platform reads from a bridge's output", () => {
	it('come whole, without their end, whichever way the output is cut into chunks', async () => {
		const output = Buffer.from('first\nsecond one\r\n\nthird é\nlast');

		for (let cut = 0; cut <= output.length; cut += 1) {
			const read = await readChunks([output.subarray(0, cut), output.subarray(cut)]);

			expect(read, `cut at ${String(cut)}`).toEqual({
				lines: ['first', 'second one', '', 'third é', 'last'],
				longLines: 0
			});
		}
	});

	it('are given at the cap and dropped past it, the line after a dropped one coming whole', async () => {
		const atCap = 'a'.repeat(CAP);
		const pastCap = 'b'.repeat(CAP + 1);

		const read = await readChunks([`${atCap}\n${pastCap}\nafter\n`, pastCap, `\n${atCap}`]);

		expect(read).toEqual({ lines: [atCap, 'after', atCap], longLines: 2 });
	});

	it('are dropped as soon as they pass the cap, with no end in sight, and hold nothing of what follows', async () => {
		const input = new PassThrough();
		const lines: string[] = [];
		let longLines = 0;
		readLines(input, CAP, {
			onLine: (line) => lines.push(line),
			onLongLine: () => {
				longLines += 1;
			}
		});

		for (let written = 0; written < 1_000; written += 1) input.write('x'.repeat(1_024));
		await nextTurn();
		const before = { lines: [...lines], longLines };
		input.write('\nnext\n');
		input.end();
		await once(input, 'end');

		expect(before).toEqual({ lines: [], longLines: 1 });
		expect(lines).toEqual(['next']);
		expect(longLines).toBe(1);
	});

	it('count their bytes, not their characters', async () => {
		const sixteenBytes = 'é'.repeat(CAP / 2);

		const read = await readChunks([`${sixteenBytes}\n${sixteenBytes}é\n`]);

		expect(read).toEqual({ lines: [sixteenBytes], longLines: 1 });
	});
});
