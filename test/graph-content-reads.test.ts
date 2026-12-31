import { pino } from 'pino';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeGraphAdapter } from '../src/product/graph/adapter.js';
import {
	MAX_READ_IMAGE_BYTES,
	MAX_READ_PHOTO_BYTES,
	type AdapterResult,
	type LinkAccess,
	type MessageFile,
	type TeamsAdapter
} from '../src/product/port.js';

// The bytes of an image, a profile photo and a file that the Graph adapter reads, and the answers
// that Graph and the host of a file's download give for them. No Docker: the simulator's adapter
// never reaches the Graph client, so this runs the Graph adapter as it runs against Graph, with the
// answers of its fetch made here, bodies longer than they declare included.

const GRAPH_URL = 'https://graph.test/v1.0';
const ACCESS: LinkAccess = { tenantId: 'tenant', teamsUserId: 'user', accessToken: 'access-token' };
const FILE: MessageFile = {
	id: 'attachment',
	name: 'plan.pdf',
	location: 'https://files.test/plan'
};
const CHUNK_BYTES = 64 * 1024;
const MAX_FILE_BYTES = 1024 * 1024;
// The address a drive item's download redirects to carries its own authorization.
const DOWNLOAD_SECRET = 'download-secret-canary';
const DOWNLOAD_URL = `https://download.test/file?authorization=${DOWNLOAD_SECRET}`;

// What a reader pulled from a body, and whether it cancelled the rest.
interface BodyLog {
	pulledBytes: number;
	wasCancelled: boolean;
}

function makeLog(): BodyLog {
	return { pulledBytes: 0, wasCancelled: false };
}

// A body of that many bytes, sent in chunks as the reader asks for them.
function makeBody(totalBytes: number, log: BodyLog): ReadableStream<Uint8Array> {
	let sentBytes = 0;
	return new ReadableStream<Uint8Array>(
		{
			pull: (controller) => {
				if (sentBytes >= totalBytes) {
					controller.close();
					return;
				}
				const size = Math.min(CHUNK_BYTES, totalBytes - sentBytes);
				sentBytes += size;
				log.pulledBytes += size;
				controller.enqueue(new Uint8Array(size));
			},
			cancel: () => {
				log.wasCancelled = true;
			}
		},
		{ highWaterMark: 0 }
	);
}

interface ContentAnswer {
	readonly totalBytes: number;
	// What the answer says it holds, which a sender may make less or more than it sends.
	readonly declaredBytes?: number;
	readonly contentType?: string;
}

function makeContentResponse(answer: ContentAnswer, log: BodyLog): Response {
	return new Response(makeBody(answer.totalBytes, log), {
		status: 200,
		headers: {
			'content-type': answer.contentType ?? 'application/octet-stream',
			...(answer.declaredBytes === undefined
				? {}
				: { 'content-length': String(answer.declaredBytes) })
		}
	});
}

// What a read gave, without its bytes, which no failed assertion should try to print: the failure,
// or the size and the media type of the content.
function summarizeRead(
	result: AdapterResult<{ readonly bytes: Uint8Array; readonly contentType: string }>
): { readonly failure: string } | { readonly bytes: number; readonly contentType: string } {
	return result.ok
		? { bytes: result.value.bytes.byteLength, contentType: result.value.contentType }
		: { failure: result.failure };
}

// The requests the adapter made, with what each carried.
interface MadeRequest {
	readonly url: string;
	readonly authorization: string | null;
}

// The answers a test gives to each address: Graph's, then the download host's.
type Answers = (url: string) => Response;

let requests: MadeRequest[] = [];
let logLines: string[] = [];
let adapter: TeamsAdapter;

function stubAnswers(answers: Answers): void {
	vi.stubGlobal(
		'fetch',
		vi.fn((input: string | URL | Request, init?: RequestInit) => {
			const url = String(input);
			const headers = new Headers(init?.headers);
			requests.push({ url, authorization: headers.get('authorization') });
			return Promise.resolve(answers(url));
		})
	);
}

beforeEach(() => {
	requests = [];
	logLines = [];
	const logger = pino(
		{ level: 'warn' },
		{
			write: (line: string) => {
				logLines.push(line);
			}
		}
	);
	adapter = makeGraphAdapter({
		client: { clientId: 'app', clientSecret: 'client-secret' },
		logger,
		graphUrl: GRAPH_URL
	});
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('the image of a message that the Graph adapter reads', () => {
	const read = (): ReturnType<TeamsAdapter['readImage']> =>
		adapter.readImage(ACCESS, 'chat', 'message', 'image');

	it('is its bytes and its media type, without the parameters', async () => {
		stubAnswers(() =>
			makeContentResponse(
				{ totalBytes: 1_024, declaredBytes: 1_024, contentType: 'Image/PNG; charset=binary' },
				makeLog()
			)
		);

		expect(summarizeRead(await read())).toEqual({ bytes: 1_024, contentType: 'image/png' });
	});

	it('is told as past the bound without being read, when its answer declares more bytes', async () => {
		const log = makeLog();
		stubAnswers(() =>
			makeContentResponse(
				{ totalBytes: MAX_READ_IMAGE_BYTES * 2, declaredBytes: MAX_READ_IMAGE_BYTES + 1 },
				log
			)
		);

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log).toEqual({ pulledBytes: 0, wasCancelled: true });
	});

	it('is read no further than the bound, whatever its answer declares', async () => {
		const log = makeLog();
		stubAnswers(() =>
			makeContentResponse({ totalBytes: MAX_READ_IMAGE_BYTES * 2, declaredBytes: 1_024 }, log)
		);

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log.pulledBytes).toBeLessThanOrEqual(MAX_READ_IMAGE_BYTES + CHUNK_BYTES);
		expect(log.wasCancelled).toBe(true);
	});

	it('is read no further than the bound when its answer declares nothing', async () => {
		const log = makeLog();
		stubAnswers(() => makeContentResponse({ totalBytes: MAX_READ_IMAGE_BYTES * 2 }, log));

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log.pulledBytes).toBeLessThanOrEqual(MAX_READ_IMAGE_BYTES + CHUNK_BYTES);
		expect(log.wasCancelled).toBe(true);
	});
});

describe('the profile photo that the Graph adapter reads', () => {
	const read = (): ReturnType<TeamsAdapter['readUserPhoto']> =>
		adapter.readUserPhoto(ACCESS, { teamsUserId: 'member', tenantId: 'tenant' });

	it('is its bytes and its media type', async () => {
		stubAnswers(() =>
			makeContentResponse({ totalBytes: 2_048, contentType: 'image/jpeg' }, makeLog())
		);

		expect(summarizeRead(await read())).toEqual({ bytes: 2_048, contentType: 'image/jpeg' });
	});

	it('is read no further than the bound, which is its own', async () => {
		const log = makeLog();
		stubAnswers(() => makeContentResponse({ totalBytes: MAX_READ_PHOTO_BYTES * 2 }, log));

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log.pulledBytes).toBeLessThanOrEqual(MAX_READ_PHOTO_BYTES + CHUNK_BYTES);
		expect(log.wasCancelled).toBe(true);
	});
});

// The drive item's size, which Graph gives first, and where its content is downloaded from.
function makeFileAnswers(download: () => Response, itemBytes = 10): Answers {
	return (url) => {
		if (url.startsWith(`${GRAPH_URL}/shares/`) && url.includes('/driveItem?')) {
			return Response.json({ size: itemBytes });
		}
		if (url.startsWith(`${GRAPH_URL}/shares/`) && url.endsWith('/driveItem/content')) {
			return new Response(null, { status: 302, headers: { location: DOWNLOAD_URL } });
		}
		if (url === DOWNLOAD_URL) return download();
		throw new Error(`No answer for ${url}`);
	};
}

describe('the file that the Graph adapter reads', () => {
	const read = (): ReturnType<TeamsAdapter['readFile']> =>
		adapter.readFile(ACCESS, FILE, MAX_FILE_BYTES);

	it('is the bytes of its download, which Graph redirects to without the link’s token going there', async () => {
		stubAnswers(
			makeFileAnswers(() =>
				makeContentResponse({ totalBytes: 4_096, contentType: 'application/pdf' }, makeLog())
			)
		);

		expect(summarizeRead(await read())).toEqual({ bytes: 4_096, contentType: 'application/pdf' });
		expect(requests.find(({ url }) => url === DOWNLOAD_URL)?.authorization).toBeNull();
		expect(logLines.join('')).not.toContain(DOWNLOAD_SECRET);
	});

	it('is told as past the bound, and not downloaded, when its drive item says so', async () => {
		stubAnswers(
			makeFileAnswers(() => makeContentResponse({ totalBytes: 10 }, makeLog()), MAX_FILE_BYTES + 1)
		);

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(requests.some(({ url }) => url === DOWNLOAD_URL)).toBe(false);
	});

	it('is told as past the bound without being read, when its download declares more bytes than the drive item said', async () => {
		const log = makeLog();
		stubAnswers(
			makeFileAnswers(() =>
				makeContentResponse(
					{ totalBytes: MAX_FILE_BYTES * 8, declaredBytes: MAX_FILE_BYTES + 1 },
					log
				)
			)
		);

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log).toEqual({ pulledBytes: 0, wasCancelled: true });
		expect(logLines.join('')).not.toContain(DOWNLOAD_SECRET);
	});

	it('is read no further than the bound when its download grows past the size its drive item gave', async () => {
		const log = makeLog();
		stubAnswers(
			makeFileAnswers(() => makeContentResponse({ totalBytes: MAX_FILE_BYTES * 8 }, log))
		);

		expect(summarizeRead(await read())).toEqual({ failure: 'UNSUPPORTED' });
		expect(log.pulledBytes).toBeLessThanOrEqual(MAX_FILE_BYTES + CHUNK_BYTES);
		expect(log.wasCancelled).toBe(true);
	});
});
