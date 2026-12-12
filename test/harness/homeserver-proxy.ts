import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

const UPLOAD_PATH = '/_matrix/media/v3/upload';
const DOWNLOAD_PATH = '/_matrix/client/v1/media/download/';

// What the bridge's media uploads meet on their way to the homeserver: nothing, the server error a
// homeserver whose media store fails answers, no answer at all, as from a homeserver that is down,
// or an answer that never comes, as from a homeserver that hangs.
export type UploadFault = 'none' | 'server_error' | 'no_answer' | 'stall';

// What the bridge's media downloads meet: nothing, a server error, no answer at all, or a wait
// until the test releases them, for it to act in between.
export type DownloadFault = 'none' | 'server_error' | 'no_answer' | 'held';

// Stands between the bridge and the homeserver, passing every request on but the uploads and the
// downloads a fault befalls. Synapse never calls it: it reaches the bridge directly.
export interface HomeserverProxy {
	readonly url: string;
	setUploadFault(fault: UploadFault): void;
	setDownloadFault(fault: DownloadFault): void;
	// The uploads a fault befell so far.
	countFaultedUploads(): number;
	countHeldDownloads(): number;
	// Passes the held downloads on to the homeserver.
	releaseDownloads(): void;
	close(): Promise<void>;
}

export async function startHomeserverProxy(homeserverUrl: string): Promise<HomeserverProxy> {
	const target = new URL(homeserverUrl);
	let uploadFault: UploadFault = 'none';
	let downloadFault: DownloadFault = 'none';
	let faultedUploads = 0;
	const heldDownloads: (() => void)[] = [];
	const findFault = (incoming: IncomingMessage): UploadFault | DownloadFault => {
		const path = incoming.url ?? '';
		if (incoming.method === 'POST' && path.startsWith(UPLOAD_PATH)) return uploadFault;
		if (incoming.method === 'GET' && path.startsWith(DOWNLOAD_PATH)) return downloadFault;
		return 'none';
	};
	const server = createServer((incoming, outgoing) => {
		const fault = findFault(incoming);
		if (fault === 'none') {
			forward(target, incoming, outgoing);
			return;
		}
		if (fault === 'held') {
			heldDownloads.push(() => forward(target, incoming, outgoing));
			return;
		}
		if (incoming.method === 'POST') faultedUploads += 1;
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
			uploadFault = next;
		},
		setDownloadFault: (next) => {
			downloadFault = next;
		},
		countFaultedUploads: () => faultedUploads,
		countHeldDownloads: () => heldDownloads.length,
		releaseDownloads: () => {
			for (const pass of heldDownloads.splice(0)) pass();
		},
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
