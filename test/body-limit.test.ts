import { describe, expect, it } from 'vitest';

import { readBodyUpTo } from '../src/infra/body.js';

const CHUNK_BYTES = 1_024;

// What a reader pulled from a body, and whether it cancelled the rest.
interface BodyLog {
	pulledBytes: number;
	wasCancelled: boolean;
}

function makeResponse(
	totalBytes: number,
	log: BodyLog,
	headers: Record<string, string> = {}
): Response {
	let sentBytes = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			pull: (controller) => {
				if (sentBytes >= totalBytes) {
					controller.close();
					return;
				}
				const size = Math.min(CHUNK_BYTES, totalBytes - sentBytes);
				sentBytes += size;
				log.pulledBytes += size;
				controller.enqueue(new Uint8Array(size).fill(7));
			},
			cancel: () => {
				log.wasCancelled = true;
			}
		},
		{ highWaterMark: 0 }
	);
	return new Response(body, { headers });
}

describe('the bytes of a body read up to a limit', () => {
	it('are all of them for a body within the limit, whatever its Content-Length says', async () => {
		const log = { pulledBytes: 0, wasCancelled: false };

		const bytes = await readBodyUpTo(
			makeResponse(3_000, log, { 'content-length': 'unknown' }),
			4_096
		);

		expect(bytes?.byteLength).toBe(3_000);
		expect(bytes?.every((byte) => byte === 7)).toBe(true);
		expect(log.wasCancelled).toBe(false);
	});

	it('are those of a body that holds exactly the limit', async () => {
		const log = { pulledBytes: 0, wasCancelled: false };

		const bytes = await readBodyUpTo(makeResponse(4_096, log), 4_096);

		expect(bytes?.byteLength).toBe(4_096);
	});

	it('are none for an empty body', async () => {
		const log = { pulledBytes: 0, wasCancelled: false };

		expect((await readBodyUpTo(new Response(null), 10))?.byteLength).toBe(0);
		expect((await readBodyUpTo(makeResponse(0, log), 10))?.byteLength).toBe(0);
	});

	it('are none, and not read at all, for a body that declares more than the limit', async () => {
		const log = { pulledBytes: 0, wasCancelled: false };

		const bytes = await readBodyUpTo(
			makeResponse(100_000, log, { 'content-length': '4097' }),
			4_096
		);

		expect(bytes).toBeNull();
		expect(log).toEqual({ pulledBytes: 0, wasCancelled: true });
	});

	it('are none, and read no further than the limit and a chunk, for a body that goes past it', async () => {
		const log = { pulledBytes: 0, wasCancelled: false };

		const bytes = await readBodyUpTo(
			makeResponse(1_000_000, log, { 'content-length': '10' }),
			4_096
		);

		expect(bytes).toBeNull();
		expect(log.pulledBytes).toBeLessThanOrEqual(4_096 + CHUNK_BYTES);
		expect(log.wasCancelled).toBe(true);
	});
});
