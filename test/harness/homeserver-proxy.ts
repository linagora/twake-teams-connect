import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const UPLOAD_PATH = '/_matrix/media/v3/upload';

// What the bridge's media uploads meet on their way to the homeserver: nothing, the server error a
// homeserver whose media store fails answers, no answer at all, as from a homeserver that is down,
// or an answer that never comes, as from a homeserver that hangs.
export type UploadFault = 'none' | 'server_error' | 'no_answer' | 'stall';

// Stands between the bridge and the homeserver, passing every request on but the uploads a fault
// befalls. Synapse never calls it: it reaches the bridge directly.
export interface HomeserverProxy {
	readonly url: string;
	setUploadFault(fault: UploadFault): void;
	// The uploads a fault befell so far.
	countFaultedUploads(): number;
	close(): Promise<void>;
}

export async function startHomeserverProxy(homeserverUrl: string): Promise<HomeserverProxy> {
	const target = new URL(homeserverUrl);
	let fault: UploadFault = 'none';
	let faulted = 0;
	const server = createServer((incoming, outgoing) => {
		const isUpload = incoming.method === 'POST' && (incoming.url ?? '').startsWith(UPLOAD_PATH);
		if (!isUpload || fault === 'none') {
			forward(target, incoming, outgoing);
			return;
		}
		faulted += 1;
		if (fault === 'no_answer') {
			incoming.socket.destroy();
			return;
		}
		incoming.resume();
		// The request stays open until the bridge gives up on it or the proxy closes.
		if (fault === 'stall') return;
		incoming.on('end', () => {
			outgoing.writeHead(500, { 'content-type': 'application/json' });
			outgoing.end(JSON.stringify({ errcode: 'M_UNKNOWN', error: 'Internal server error' }));
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		setUploadFault: (next) => {
			fault = next;
		},
		countFaultedUploads: () => faulted,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.closeAllConnections();
				server.close((error) => (error ? reject(error) : resolve()));
			})
	};
}

function forward(target: URL, incoming: IncomingMessage, outgoing: ServerResponse): void {
	const upstream = request(
		{
			protocol: target.protocol,
			hostname: target.hostname,
			port: target.port,
			method: incoming.method,
			path: incoming.url,
			headers: { ...incoming.headers, host: target.host }
		},
		(answer) => {
			outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
			answer.pipe(outgoing);
		}
	);
	upstream.on('error', () => outgoing.destroy());
	incoming.pipe(upstream);
}
