import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { gunzipSync } from 'node:zlib';

// Stands in for Sentry's ingestion: keeps every envelope the bridge sends, as text.
export interface FakeSentry {
	readonly dsn: string;
	readonly envelopes: readonly string[];
	close(): Promise<void>;
}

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
		close: async () => {
			server.close();
			await once(server, 'close');
		}
	};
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
