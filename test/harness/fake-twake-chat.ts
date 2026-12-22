import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

const USER_INFO_PATH = /^\/_twake\/v1\/user_info\/([^/]+)$/u;
// Where a server that redirects sends the bridge, and where it answers a language to whoever comes.
const ELSEWHERE_PATH = '/elsewhere';

// How the server answers: as it does, as a server that fails does, as one that sends its callers to
// another address does, or after a wait.
export type TwakeChatMode = 'up' | 'down' | 'redirects' | { readonly slowMs: number };

// A request for a person's information, as the server saw it: whom it asked about, and whose token
// it came with, as the homeserver tells it, none for a token the homeserver does not know.
export interface UserInfoAsk {
	readonly about: string;
	readonly signedInAs: string | null;
}

export interface FakeTwakeChat {
	readonly url: string;
	// The language the server keeps for a person, as a tag; none for a person who chose none, for
	// whom its answer has no `language` at all. A person it was told nothing of has none.
	setLanguage(userId: string, language: string | null): void;
	// What the server answers in `language` for a person, whatever it is: a null, an empty string, a
	// number, as a server that keeps its settings in another shape does.
	setLanguageValue(userId: string, value: unknown): void;
	// Whether the server has no profile for a person, which it answers with a 404.
	setNoProfile(userId: string, noProfile: boolean): void;
	setMode(mode: TwakeChatMode): void;
	readonly asks: readonly UserInfoAsk[];
	// Every token the server received, a valid one or not: the tests that the bridge never sends the
	// token of its application service read it, and hide the others from the bridge's logs.
	readonly receivedTokens: readonly string[];
	// The requests that came to the address a redirect named, each with the token it carried, none
	// for a request with no token: a bridge that follows no redirect leaves it empty.
	readonly followed: readonly (string | null)[];
	close(): Promise<void>;
}

const whoAmI = z.object({ user_id: z.string() });

// Plays the organization's Twake Chat server for what the bridge asks of it: a person's language,
// at a route that any account of the homeserver may call. The server knows a token as the
// homeserver does, which it asks, as Twake Chat's server does.
export async function startFakeTwakeChat(homeserverUrl: string): Promise<FakeTwakeChat> {
	// What each person's `language` is in the answer: undefined leaves the field out.
	const languages = new Map<string, unknown>();
	const withoutProfile = new Set<string>();
	const asks: UserInfoAsk[] = [];
	const receivedTokens: string[] = [];
	const followed: (string | null)[] = [];
	let mode: TwakeChatMode = 'up';
	const fetchSignedInUser = async (token: string): Promise<string | null> => {
		const answer = await fetch(`${homeserverUrl}/_matrix/client/v3/account/whoami`, {
			headers: { authorization: `Bearer ${token}` }
		});
		return answer.status === 200 ? whoAmI.parse(await answer.json()).user_id : null;
	};
	const answerRequest = async (
		incoming: IncomingMessage,
		outgoing: ServerResponse
	): Promise<void> => {
		const asked = new URL(incoming.url ?? '/', 'http://server');
		const token = /^Bearer (.+)$/u.exec(incoming.headers.authorization ?? '')?.[1] ?? null;
		if (incoming.method === 'GET' && asked.pathname === ELSEWHERE_PATH) {
			followed.push(token);
			outgoing.writeHead(200, { 'content-type': 'application/json' });
			outgoing.end(JSON.stringify({ uid: 'anyone', language: 'de' }));
			return;
		}
		const match = USER_INFO_PATH.exec(asked.pathname);
		if (incoming.method !== 'GET' || match?.[1] === undefined) {
			outgoing.writeHead(404).end();
			return;
		}
		const about = decodeURIComponent(match[1]);
		if (token !== null) receivedTokens.push(token);
		const signedInAs = token === null ? null : await fetchSignedInUser(token);
		asks.push({ about, signedInAs });
		if (mode === 'redirects') {
			outgoing.writeHead(302, { location: ELSEWHERE_PATH }).end();
			return;
		}
		if (typeof mode === 'object') await sleep(mode.slowMs);
		if (mode === 'down') {
			outgoing.writeHead(503).end();
			return;
		}
		if (signedInAs === null) {
			outgoing.writeHead(401, { 'content-type': 'application/json' });
			outgoing.end(JSON.stringify({ message: 'Unauthorized' }));
			return;
		}
		if (withoutProfile.has(about)) {
			outgoing.writeHead(404, { 'content-type': 'application/json' });
			outgoing.end(JSON.stringify({ message: 'No such user' }));
			return;
		}
		outgoing.writeHead(200, { 'content-type': 'application/json' });
		outgoing.end(
			JSON.stringify({ uid: about, display_name: 'Someone', language: languages.get(about) })
		);
	};
	const server = createServer((incoming, outgoing) => {
		// A request the fake cannot answer, as when the homeserver is gone, ends with the connection.
		answerRequest(incoming, outgoing).catch(() => {
			outgoing.destroy();
		});
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const { port } = server.address() as AddressInfo;
	return {
		url: `http://127.0.0.1:${port}`,
		setLanguage: (userId, language) => {
			languages.set(userId, language ?? undefined);
		},
		setLanguageValue: (userId, value) => {
			languages.set(userId, value);
		},
		setNoProfile: (userId, noProfile) => {
			if (noProfile) withoutProfile.add(userId);
			else withoutProfile.delete(userId);
		},
		setMode: (next) => {
			mode = next;
		},
		asks,
		receivedTokens,
		followed,
		close: () =>
			new Promise<void>((resolve, reject) => {
				server.closeAllConnections();
				server.close((error) => (error ? reject(error) : resolve()));
			})
	};
}
