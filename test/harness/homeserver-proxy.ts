import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { z } from 'zod';

const UPLOAD_PATH = '/_matrix/media/v3/upload';
const DOWNLOAD_PATH = '/_matrix/client/v1/media/download/';
const SEND_MESSAGE_PATH = /^\/_matrix\/client\/v3\/rooms\/[^/]+\/send\/m\.room\.message\//u;
const WHO_AM_I_PATH = '/_matrix/client/v3/account/whoami';
const JOIN_PATH = /^\/_matrix\/client\/v3\/rooms\/[^/]+\/join$/u;
const LEAVE_PATH = /^\/_matrix\/client\/v3\/rooms\/[^/]+\/leave$/u;
const CREATE_ROOM_PATH = '/_matrix/client/v3/createRoom';
const PROFILE_PATH = /^\/_matrix\/client\/v3\/profile\//u;
const ROOM_PATH = /^\/_matrix\/client\/v3\/rooms\/([^/]+)\//u;
const WELL_KNOWN_CLIENT_PATH = '/.well-known/matrix/client';

// The encryption event the proxy adds to a room's creation.
const ENCRYPTION_STATE = {
	type: 'm.room.encryption',
	state_key: '',
	content: { algorithm: 'm.megolm.v1.aes-sha2' }
};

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

// What the bridge's leaves in a ghost's name meet, as its joins do.
export type LeaveFault = JoinFault;

// What the bridge's calls in a room meet, whoever makes them: nothing, or the 503 of a homeserver
// unavailable for now, until the test sets none again.
export type RoomFault = 'none' | { readonly roomId: string };

// What the homeserver's well-known says of the common settings of Twake Workplace, where a person
// chooses their language: that they are on, that they are off, or nothing.
export type CommonSettings = 'on' | 'off' | 'absent';

// Stands between the bridge and the homeserver, passing every request on but the uploads, the
// downloads, the message sends, the who-am-I, the joins in a user's name and the calls in a room a
// fault befalls, and the room creations it encrypts. Synapse never calls it: it reaches the bridge
// directly.
export interface HomeserverProxy {
	readonly url: string;
	setUploadFault(fault: UploadFault): void;
	setDownloadFault(fault: DownloadFault): void;
	setSendFault(fault: SendFault): void;
	setWhoAmIFault(fault: WhoAmIFault): void;
	setJoinFault(fault: JoinFault): void;
	setLeaveFault(fault: LeaveFault): void;
	setRoomFault(fault: RoomFault): void;
	// How long the homeserver takes to answer the bridge's reads of a profile, as one that is slow.
	setProfileDelay(delayMs: number): void;
	// Whether the rooms the bridge creates come out encrypted, as from a homeserver that encrypts
	// the rooms it creates (ADR 0003): each creation's initial state gets an encryption event.
	setCreatedRoomsEncrypted(encrypted: boolean): void;
	// The address of the organization's Twake Chat server, which a homeserver of Twake Chat names in
	// its well-known (`t.server`), with whether the common settings are on (`app.twake.chat`): the
	// proxy answers the well-known with them, as such a homeserver does, or passes the request on
	// while there is no address. The common settings are on unless the test says otherwise.
	setTwakeServer(url: string | null, commonSettings?: CommonSettings): void;
	// The uploads a fault befell so far.
	countFaultedUploads(): number;
	// The message sends a fault befell so far.
	countFaultedSends(): number;
	// The calls in a room a fault befell so far.
	countFaultedRoomCalls(): number;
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
	let leaveFault: LeaveFault = 'none';
	let roomFault: RoomFault = 'none';
	let faultedRoomCalls = 0;
	let profileDelayMs = 0;
	let createdRoomsEncrypted = false;
	let twakeServerUrl: string | null = null;
	let commonSettingsSaid: CommonSettings = 'on';
	const heldDownloads: (() => void)[] = [];
	// A room creation is read whole, for its initial state to get the encryption event.
	const passEncryptedCreation = (incoming: IncomingMessage, outgoing: ServerResponse): void => {
		readWhole(incoming, (body) => {
			const creation = roomCreation.parse(JSON.parse(body.toString('utf8')));
			const initialState = [...(creation.initial_state ?? []), ENCRYPTION_STATE];
			const content = Buffer.from(JSON.stringify({ ...creation, initial_state: initialState }));
			forward(target, incoming, outgoing, content);
		});
	};
	const findFault = (incoming: IncomingMessage): UploadFault | DownloadFault => {
		const path = incoming.url ?? '';
		if (incoming.method === 'POST' && path.startsWith(UPLOAD_PATH)) return uploadFault;
		if (incoming.method === 'GET' && path.startsWith(DOWNLOAD_PATH)) return downloadFault;
		return 'none';
	};
	// A message send is read whole, for its body to tell whether the fault befalls it.
	const passOrFailSend = (incoming: IncomingMessage, outgoing: ServerResponse): void => {
		readWhole(incoming, (content) => {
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
		const asked = new URL(incoming.url ?? '/', 'http://proxy');
		if (
			twakeServerUrl !== null &&
			incoming.method === 'GET' &&
			asked.pathname === WELL_KNOWN_CLIENT_PATH
		) {
			outgoing.writeHead(200, { 'content-type': 'application/json' });
			outgoing.end(
				JSON.stringify({
					'm.homeserver': { base_url: target.origin },
					't.server': { base_url: twakeServerUrl },
					...(commonSettingsSaid === 'absent'
						? {}
						: { 'app.twake.chat': { common_settings: { enabled: commonSettingsSaid === 'on' } } })
				})
			);
			return;
		}
		if (roomFault !== 'none' && findRoomId(asked.pathname) === roomFault.roomId) {
			faultedRoomCalls += 1;
			incoming.resume();
			incoming.on('end', () => answerUnavailable(outgoing));
			return;
		}
		if (incoming.method === 'PUT' && SEND_MESSAGE_PATH.test(incoming.url ?? '')) {
			passOrFailSend(incoming, outgoing);
			return;
		}
		if (
			createdRoomsEncrypted &&
			incoming.method === 'POST' &&
			asked.pathname === CREATE_ROOM_PATH
		) {
			passEncryptedCreation(incoming, outgoing);
			return;
		}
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
		if (
			leaveFault !== 'none' &&
			incoming.method === 'POST' &&
			LEAVE_PATH.test(asked.pathname) &&
			asked.searchParams.get('user_id') === leaveFault.userId
		) {
			const { answer } = leaveFault;
			leaveFault = leaveFault.times > 1 ? { ...leaveFault, times: leaveFault.times - 1 } : 'none';
			incoming.resume();
			incoming.on('end', () =>
				answer === 'forbidden' ? answerForbidden(outgoing) : answerServerError(outgoing)
			);
			return;
		}
		if (profileDelayMs > 0 && incoming.method === 'GET' && PROFILE_PATH.test(asked.pathname)) {
			setTimeout(() => forward(target, incoming, outgoing, null), profileDelayMs);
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
		setLeaveFault: (next) => {
			leaveFault = next;
		},
		setRoomFault: (next) => {
			roomFault = next;
		},
		setProfileDelay: (next) => {
			profileDelayMs = next;
		},
		setCreatedRoomsEncrypted: (encrypted) => {
			createdRoomsEncrypted = encrypted;
		},
		setTwakeServer: (url, commonSettings = 'on') => {
			twakeServerUrl = url;
			commonSettingsSaid = commonSettings;
		},
		countFaultedUploads: () => faultedUploads,
		countFaultedSends: () => faultedSends,
		countFaultedRoomCalls: () => faultedRoomCalls,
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

function answerUnavailable(outgoing: ServerResponse): void {
	outgoing.writeHead(503, { 'content-type': 'application/json' });
	outgoing.end(JSON.stringify({ errcode: 'M_UNKNOWN', error: 'Service unavailable' }));
}

function answerForbidden(outgoing: ServerResponse): void {
	outgoing.writeHead(403, { 'content-type': 'application/json' });
	outgoing.end(JSON.stringify({ errcode: 'M_FORBIDDEN', error: 'Forbidden' }));
}

// The room a call of the Client-Server API acts in, as its path names it, or null for another call.
function findRoomId(path: string): string | null {
	const match = ROOM_PATH.exec(path);
	return match?.[1] === undefined ? null : decodeURIComponent(match[1]);
}

// The body of a message's content, or null for content that holds none.
function readMessageBody(content: Buffer): string | null {
	const parsed = messageContent.safeParse(JSON.parse(content.toString('utf8')));
	return parsed.success ? parsed.data.body : null;
}

const messageContent = z.object({ body: z.string() });

// A room creation's body, whose other keys pass on as they came.
const roomCreation = z.looseObject({ initial_state: z.array(z.unknown()).optional() });

// Hands the request's body over once it came whole.
function readWhole(incoming: IncomingMessage, then: (body: Buffer) => void): void {
	const chunks: Buffer[] = [];
	incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
	incoming.on('end', () => {
		then(Buffer.concat(chunks));
	});
}

// Passes the request on, with the body read already, which may have changed and gives its length,
// or else as it comes, to its own path or to the one given.
function forward(
	target: URL,
	incoming: IncomingMessage,
	outgoing: ServerResponse,
	content: Buffer | null,
	path: string | undefined = incoming.url
): void {
	const length = content === null ? {} : { 'content-length': String(content.length) };
	const upstream = request(
		{
			protocol: target.protocol,
			hostname: target.hostname,
			port: target.port,
			method: incoming.method,
			path,
			headers: { ...incoming.headers, host: target.host, ...length }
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
