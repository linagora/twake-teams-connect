import { fastify } from 'fastify';

import { LISTEN_HOST_FOR_CONTAINERS } from './synapse.js';

// A fake of a Matrix homeserver that answers what the platform asks of one before it creates an
// organization's bridge: the versions of the client-server API it speaks, which a homeserver gives
// to anyone, at any prefix it is served under. It is no Synapse, and runs no container: a bridge
// that waits for its home tenant registers nowhere and starts no process, so that nothing else of
// the homeserver is called. A test gives it the answer of a homeserver that does not do as it
// should.
//
// A bridge that runs against it gets ready, which is all that a test of the platform asks of the
// bridge's process: it answers the registration of the bridge bot and the check of the bot's token,
// the two calls of the bridge's readiness (`ensureBot` and `isTokenAccepted`, src/homeserver/
// gateway.ts). It knows no other account unless a test gives it one, as a homeserver whose people
// have not signed in yet, so that the bridge bot finds no Matrix account to write to, which Twake Chat
// makes when its user first signs in. For an account it knows, it opens the direct chat that the bot
// asks for and keeps what the bot writes there, so that a test of the platform sees what the bot says
// once a session made an account ready; what a bridge does with real rooms and messages is the
// bridge's own black-box suite's, against a Synapse.
export interface FakeHomeserver {
	// Where the platform reaches it, with no trailing slash.
	readonly url: string;
	// The paths it was asked for, in order, with the authorization header of each: the platform's
	// check of the versions sends none.
	readonly requests: readonly { readonly path: string; readonly authorization: string | null }[];
	// What it answers from now on.
	answerWith(behaviour: HomeserverBehaviour): void;
	// A person whose Matrix account exists, as one who signed in to Twake Chat: the bridge bot finds
	// their profile, opens a direct chat with them, and what it writes there is kept in `messages`.
	knowAccount(userId: string): void;
	// What the bridge bot wrote in the rooms it opened, in order.
	readonly messages: readonly {
		readonly roomId: string;
		// The person whom the bot opened the room for.
		readonly to: string | null;
		readonly body: string;
	}[];
	close(): Promise<void>;
}

export type HomeserverBehaviour =
	// A list of versions, as a homeserver gives.
	| 'versions'
	// A status that is no success, with a Matrix error, as a homeserver that is starting or whose
	// proxy has no upstream gives.
	| { readonly status: number }
	// A success whose body is no list of versions, as any web server that is no homeserver gives.
	| 'not a homeserver'
	// Its versions, as any homeserver gives anyone, and a refusal of the bridge's token: it holds none
	// of the bridge's registrations, as the Synapse of another organization.
	| 'refuses the bridge';

export interface FakeHomeserverOptions {
	// The address it listens on: every address on Linux by default, where a container reaches it.
	readonly listenHost?: string;
}

const VERSIONS_PATH = '/_matrix/client/versions';
const REGISTER_PATH = '/_matrix/client/v3/register';
const WHO_AM_I_PATH = '/_matrix/client/v3/account/whoami';
const CREATE_ROOM_PATH = '/_matrix/client/v3/createRoom';
const PROFILE_PATH = /\/_matrix\/client\/v3\/profile\/([^/]+)$/;
const ENCRYPTION_STATE_PATH = /\/_matrix\/client\/v3\/rooms\/[^/]+\/state\/m\.room\.encryption\/?$/;
const SEND_PATH = /\/_matrix\/client\/v3\/rooms\/([^/]+)\/send\/m\.room\.message\/[^/]+$/;

export async function startFakeHomeserver(
	options: FakeHomeserverOptions = {}
): Promise<FakeHomeserver> {
	const requests: { path: string; authorization: string | null }[] = [];
	let behaviour: HomeserverBehaviour = 'versions';
	const knownAccounts = new Set<string>();
	const messages: { roomId: string; to: string | null; body: string }[] = [];
	const invitees = new Map<string, string>();
	let roomCount = 0;
	let eventCount = 0;
	const app = fastify({ logger: false });
	const unrecognized = {
		errcode: 'M_UNRECOGNIZED',
		error: 'Unrecognized request'
	} as const;
	const unknownToken = { errcode: 'M_UNKNOWN_TOKEN', error: 'Unknown access token' } as const;
	// What a request asks for, whatever prefix the homeserver is served under and whatever its query.
	const record = (url: string, authorization: string | undefined): string => {
		requests.push({ path: url, authorization: authorization ?? null });
		return url.split('?')[0] ?? '';
	};
	app.get('/*', async (request, reply) => {
		const path = record(request.url, request.headers.authorization);
		if (path.endsWith(WHO_AM_I_PATH)) {
			return behaviour === 'refuses the bridge'
				? reply.code(401).send(unknownToken)
				: reply.send({ user_id: '@teamsbot:fake', is_guest: false });
		}
		// A direct chat that the bridge bot opened is not encrypted: the room has no such state.
		if (ENCRYPTION_STATE_PATH.test(path)) {
			return reply.code(404).send({ errcode: 'M_NOT_FOUND', error: 'No such state' });
		}
		const profile = PROFILE_PATH.exec(path);
		if (profile !== null && knownAccounts.has(decodeURIComponent(profile[1] ?? ''))) {
			return reply.send({});
		}
		if (!path.endsWith(VERSIONS_PATH)) return reply.code(404).send(unrecognized);
		if (behaviour === 'versions' || behaviour === 'refuses the bridge') {
			return reply.send({ versions: ['v1.1', 'v1.11'] });
		}
		if (behaviour === 'not a homeserver') {
			return reply.type('text/html').send('<!doctype html><title>Welcome</title>');
		}
		return reply.code(behaviour.status).send({ errcode: 'M_UNKNOWN', error: 'Not today' });
	});
	// A room that the bridge bot opens for a person, as the direct chat where it writes to them.
	app.post('/*', async (request, reply) => {
		const path = record(request.url, request.headers.authorization);
		if (path.endsWith(CREATE_ROOM_PATH)) {
			roomCount += 1;
			const roomId = `!room-${String(roomCount)}:fake`;
			const creation: unknown = request.body;
			const invite =
				typeof creation === 'object' && creation !== null && 'invite' in creation
					? creation.invite
					: null;
			const [invitee] = Array.isArray(invite) ? (invite as unknown[]) : [];
			if (typeof invitee === 'string') invitees.set(roomId, invitee);
			return reply.send({ room_id: roomId });
		}
		if (!path.endsWith(REGISTER_PATH)) return reply.code(404).send(unrecognized);
		if (behaviour === 'refuses the bridge') return reply.code(401).send(unknownToken);
		const body: unknown = request.body;
		const username =
			typeof body === 'object' && body !== null && 'username' in body ? String(body.username) : '';
		return reply.send({ user_id: `@${username}:fake` });
	});
	// A message of the bridge bot, which the fake keeps and takes as sent.
	app.put('/*', async (request, reply) => {
		const path = record(request.url, request.headers.authorization);
		const sent = SEND_PATH.exec(path);
		if (sent === null) return reply.code(404).send(unrecognized);
		const body: unknown = request.body;
		const text = typeof body === 'object' && body !== null && 'body' in body ? body.body : '';
		const roomId = decodeURIComponent(sent[1] ?? '');
		messages.push({ roomId, to: invitees.get(roomId) ?? null, body: String(text) });
		eventCount += 1;
		return reply.send({ event_id: `$event-${String(eventCount)}` });
	});
	await app.listen({ host: options.listenHost ?? LISTEN_HOST_FOR_CONTAINERS, port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');
	return {
		url: `http://127.0.0.1:${address.port}`,
		requests,
		answerWith: (next) => {
			behaviour = next;
		},
		knowAccount: (userId) => {
			knownAccounts.add(userId);
		},
		messages,
		close: () => app.close()
	};
}
