import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

const UPLOAD_PATH = '/_matrix/media/v3/upload';
const DOWNLOAD_PATH = '/_matrix/client/v1/media/download/';
const SEND_MESSAGE_PATH = /^\/_matrix\/client\/v3\/rooms\/[^/]+\/send\/m\.room\.message\//u;
const WHO_AM_I_PATH = '/_matrix/client/v3/account/whoami';
const JOIN_PATH = /^\/_matrix\/client\/v3\/rooms\/[^/]+\/join$/u;

// What the bridge's media uploads meet on their way to the homeserver: nothing, the server error a
// homeserver whose media store fails answers, no answer at all, as from a homeserver that is down,
// or an answer that never comes, as from a homeserver that hangs.
export type UploadFault = 'none' | 'server_error' | 'no_answer' | 'stall';

// What the bridge's media downloads meet: nothing, a server error, no answer at all, or a wait
// until the test releases them, for it to act in between.
export type DownloadFault = 'none' | 'server_error' | 'no_answer' | 'held';

// What the bridge's message sends meet: nothing, or for the next sends of a message with the body,
// as many times as given, a server error, or the refusal a homeserver answers for good.
export type SendFault =
	| 'none'
	| {
			readonly body: string;
			readonly times: number;
			readonly answer: 'server_error' | 'forbidden';
	  };

// What the bridge's who-am-I in a user's name meets: nothing, a server error, or a homeserver that
// drops the user_id parameter and answers for the token's own user.
export type WhoAmIFault = 'none' | 'server_error' | 'user_id_dropped';

// What the bridge's joins in the user's name meet: nothing, or for the next ones, as many times as
// given, a server error, or the refusal a homeserver answers for good.
export type JoinFault =
	| 'none'
	| {
			readonly userId: string;
			readonly times: number;
			readonly answer: 'server_error' | 'forbidden';
	  };

// Stands between the bridge and the homeserver, passing every request on but the uploads, the
// downloads, the message sends, the who-am-I and the joins in a user's name a fault befalls.
// Synapse never calls it: it reaches the bridge directly.
export interface HomeserverProxy {
	readonly url: string;
	setUploadFault(fault: UploadFault): void;
	setDownloadFault(fault: DownloadFault): void;
	setSendFault(fault: SendFault): void;
	setWhoAmIFault(fault: WhoAmIFault): void;
	setJoinFault(fault: JoinFault): void;
	// The uploads a fault befell so far.
	countFaultedUploads(): number;
	// The message sends a fault befell so far.
	countFaultedSends(): number;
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
	let sendFault: SendFault = 'none';
	let faultedSends = 0;
	let whoAmIFault: WhoAmIFault = 'none';
	let joinFault: JoinFault = 'none';
	const heldDownloads: (() => void)[] = [];
	const findFault = (incoming: IncomingMessage): UploadFault | DownloadFault => {
		const path = incoming.url ?? '';
		if (incoming.method === 'POST' && path.startsWith(UPLOAD_PATH)) return uploadFault;
		if (incoming.method === 'GET' && path.startsWith(DOWNLOAD_PATH)) return downloadFault;
		return 'none';
	};
	// A message send is read whole, for its body to tell whether the fault befalls it.
	const passOrFailSend = (incoming: IncomingMessage, outgoing: ServerResponse): void => {
		const chunks: Buffer[] = [];
		incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
		incoming.on('end', () => {
			const content = Buffer.concat(chunks);
			if (sendFault !== 'none' && readMessageBody(content) === sendFault.body) {
				const { answer } = sendFault;
				sendFault = sendFault.times > 1 ? { ...sendFault, times: sendFault.times - 1 } : 'none';
				faultedSends += 1;
				if (answer === 'forbidden') answerForbidden(outgoing);
				else answerServerError(outgoing);
				return;
			}
			forward(target, incoming, outgoing, content);
		});
	};
	const server = createServer((incoming, outgoing) => {
		if (incoming.method === 'PUT' && SEND_MESSAGE_PATH.test(incoming.url ?? '')) {
			passOrFailSend(incoming, outgoing);
			return;
		}
		const asked = new URL(incoming.url ?? '/', 'http://proxy');
		if (
			whoAmIFault !== 'none' &&
			asked.pathname === WHO_AM_I_PATH &&
			asked.searchParams.has('user_id')
		) {
			if (whoAmIFault === 'server_error') {
				answerServerError(outgoing);
				return;
			}
			asked.searchParams.delete('user_id');
			forward(target, incoming, outgoing, null, `${asked.pathname}${asked.search}`);
			return;
		}
		if (
			joinFault !== 'none' &&
			incoming.method === 'POST' &&
			JOIN_PATH.test(asked.pathname) &&
			asked.searchParams.get('user_id') === joinFault.userId
		) {
			const { answer } = joinFault;
			joinFault = joinFault.times > 1 ? { ...joinFault, times: joinFault.times - 1 } : 'none';
			incoming.resume();
			incoming.on('end', () =>
				answer === 'forbidden' ? answerForbidden(outgoing) : answerServerError(outgoing)
			);
			return;
		}
		const fault = findFault(incoming);
		if (fault === 'none') {
			forward(target, incoming, outgoing, null);
			return;
		}
		if (fault === 'held') {
			heldDownloads.push(() => forward(target, incoming, outgoing, null));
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
		incoming.on('end', () => answerServerError(outgoing));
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
		setSendFault: (next) => {
			sendFault = next;
		},
		setWhoAmIFault: (next) => {
			whoAmIFault = next;
		},
		setJoinFault: (next) => {
			joinFault = next;
		},
		countFaultedUploads: () => faultedUploads,
		countFaultedSends: () => faultedSends,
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

function answerServerError(outgoing: ServerResponse): void {
	outgoing.writeHead(500, { 'content-type': 'application/json' });
	outgoing.end(JSON.stringify({ errcode: 'M_UNKNOWN', error: 'Internal server error' }));
}

function answerForbidden(outgoing: ServerResponse): void {
	outgoing.writeHead(403, { 'content-type': 'application/json' });
	outgoing.end(JSON.stringify({ errcode: 'M_FORBIDDEN', error: 'Forbidden' }));
}

// The body of a message's content, or null for content that holds none.
function readMessageBody(content: Buffer): string | null {
	const parsed = messageContent.safeParse(JSON.parse(content.toString('utf8')));
	return parsed.success ? parsed.data.body : null;
}

const messageContent = z.object({ body: z.string() });

// Passes the request on, with the body read already, or else as it comes, to its own path or to
// the one given.
function forward(
	target: URL,
	incoming: IncomingMessage,
	outgoing: ServerResponse,
	content: Buffer | null,
	path: string | undefined = incoming.url
): void {
	const upstream = request(
		{
			protocol: target.protocol,
			hostname: target.hostname,
			port: target.port,
			method: incoming.method,
			path,
			headers: { ...incoming.headers, host: target.host }
		},
		(answer) => {
			outgoing.writeHead(answer.statusCode ?? 502, answer.headers);
			answer.pipe(outgoing);
		}
	);
	upstream.on('error', () => outgoing.destroy());
	if (content === null) incoming.pipe(upstream);
	else upstream.end(content);
}
