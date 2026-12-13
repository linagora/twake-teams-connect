import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { gunzipSync } from 'node:zlib';
import { z } from 'zod';

// Stands in for Sentry's ingestion: keeps every envelope the bridge sends, as text.
export interface FakeSentry {
	readonly dsn: string;
	readonly envelopes: readonly string[];
	// The errors the envelopes report so far, as opposed to sessions.
	listErrorReports(): ErrorReport[];
	close(): Promise<void>;
}

// An error the bridge reported: its type, and the ids it carries as tags.
export interface ErrorReport {
	readonly type: string;
	readonly tags: Readonly<Record<string, string>>;
}

const sentEvent = z.object({
	exception: z.object({ values: z.array(z.object({ type: z.string() })).min(1) }),
	tags: z.record(z.string(), z.string()).optional()
});

export async function startFakeSentry(): Promise<FakeSentry> {
	const envelopes: string[] = [];
	const server = createServer((request, response) => {
		receive(request, response, envelopes).catch(() => response.destroy());
	});
	server.listen(0, '127.0.0.1');
	await once(server, 'listening');
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('No port was assigned');
	return {
		dsn: `http://public@127.0.0.1:${address.port}/1`,
		envelopes,
		listErrorReports: () => envelopes.flatMap(readErrorReports),
		close: async () => {
			server.close();
			await once(server, 'close');
		}
	};
}

// An envelope's lines are its header, then each item's header followed by its payload.
function readErrorReports(envelope: string): ErrorReport[] {
	const lines = envelope.split('\n');
	return lines.flatMap((line, index) => {
		if (!line.includes('"type":"event"')) return [];
		const event = sentEvent.safeParse(JSON.parse(lines[index + 1] ?? 'null'));
		if (!event.success) return [];
		const [exception] = event.data.exception.values;
		return exception === undefined ? [] : [{ type: exception.type, tags: event.data.tags ?? {} }];
	});
}

async function receive(
	request: IncomingMessage,
	response: ServerResponse,
	envelopes: string[]
): Promise<void> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(Buffer.from(chunk));
	const body = Buffer.concat(chunks);
	envelopes.push(
		(request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body).toString()
	);
	response.writeHead(200, { 'content-type': 'application/json' }).end('{}');
}
