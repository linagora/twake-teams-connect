import { Appservice, LogService } from '@vector-im/matrix-bot-sdk';

import type { Config } from '../config.js';
import { summarizeError } from '../infra/errors.js';
import { makeRegistration } from './registration.js';

const REQUEST_TIMEOUT_MS = 15_000;

export interface HomeserverFailure {
	// A transient failure may pass on a later try; a permanent one never will.
	readonly kind: 'transient' | 'permanent';
	readonly status: number | null;
	readonly errcode: string | null;
}

export type HomeserverCallResult =
	{ readonly ok: true } | { readonly ok: false; readonly failure: HomeserverFailure };

// The outbound half of the homeserver gateway: every call the bridge makes to the homeserver.
export interface HomeserverGateway {
	readonly botUserId: string;
	isBridgeUser(userId: string): boolean;
	joinRoom(roomId: string): Promise<HomeserverCallResult>;
	leaveRoom(roomId: string): Promise<HomeserverCallResult>;
	sendNotice(
		roomId: string,
		text: string,
		matrixTransactionId: string
	): Promise<HomeserverCallResult>;
	isTokenAccepted(): Promise<boolean>;
}

export function makeHomeserverGateway(config: Config): HomeserverGateway {
	silenceSdkLogs();
	// The SDK's own HTTP listener never starts: Fastify receives the transactions, so that their
	// ids commit with their effects. The SDK serves the calls to the homeserver only.
	const appservice = new Appservice({
		homeserverName: config.homeserverName,
		homeserverUrl: config.homeserverUrl,
		port: config.httpPort,
		bindAddress: config.httpHost,
		registration: makeRegistration(config)
	});
	const bot = appservice.botClient;

	const call = async (
		method: 'GET' | 'POST' | 'PUT',
		path: string,
		body: object | null
	): Promise<HomeserverCallResult> => {
		try {
			await bot.doRequest(method, path, null, body, REQUEST_TIMEOUT_MS);
			return { ok: true };
		} catch (error: unknown) {
			return { ok: false, failure: classifyFailure(error) };
		}
	};

	const room = (roomId: string): string => `/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}`;

	return {
		botUserId: appservice.botUserId,
		isBridgeUser: (userId) => appservice.isNamespacedUser(userId),
		joinRoom: (roomId) => call('POST', `${room(roomId)}/join`, {}),
		leaveRoom: (roomId) => call('POST', `${room(roomId)}/leave`, {}),
		sendNotice: (roomId, text, matrixTransactionId) =>
			call(
				'PUT',
				`${room(roomId)}/send/m.room.message/${encodeURIComponent(matrixTransactionId)}`,
				{ msgtype: 'm.notice', body: text }
			),
		isTokenAccepted: async () => (await call('GET', '/_matrix/client/v3/account/whoami', null)).ok
	};
}

function classifyFailure(error: unknown): HomeserverFailure {
	const { status, errcode } = summarizeError(error);
	// No status means the request did not complete. A 401 means the bridge's own token was
	// refused, which a corrected deployment fixes, never the call itself.
	const transient =
		status === null || status === 401 || status === 408 || status === 429 || status >= 500;
	return { kind: transient ? 'transient' : 'permanent', status, errcode };
}

// The SDK logs request and response bodies and user ids. The bridge logs each failure itself,
// with ids only.
function silenceSdkLogs(): void {
	const discard = (): void => undefined;
	LogService.setLogger({
		info: discard,
		warn: discard,
		error: discard,
		debug: discard,
		trace: discard
	});
}
