import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { useStack } from './harness/stack.js';
import {
	HOST_FROM_CONTAINERS,
	LISTEN_HOST_FOR_CONTAINERS,
	SERVER_NAME
} from './harness/synapse.js';
import { waitForValue } from './harness/wait.js';

const APP_ID = 'com.linagora.twake_teams_connect.test';

const userInfo = z.object({ sub: z.string() });
const pushRequest = z.object({
	notification: z.object({
		event_id: z.string().optional(),
		room_id: z.string().optional(),
		devices: z.array(z.object({ pushkey: z.string() }))
	})
});

// A push of an event that a push gateway got from the homeserver, and the pushkeys of the pushers it
// is for.
interface Push {
	readonly eventId: string;
	readonly roomId: string | null;
	readonly pushkeys: readonly string[];
}

interface PushGateway {
	// The URL the homeserver calls, from its container.
	readonly url: string;
	// The bodies of the homeserver's requests, as they came.
	readonly requests: readonly string[];
	close(): Promise<void>;
}

// The settings the notification service needs from the disposable homeserver (#190).
describe('the disposable homeserver', () => {
	const stack = useStack();

	it('vouches at its OpenID userinfo endpoint for a token one of its users asked for, and for no other', async () => {
		const colleague = await stack().registerUser('colleague');

		const token = await colleague.requestOpenIdToken();

		expect(token.matrixServerName).toBe(SERVER_NAME);
		expect(await fetchUserInfo(stack().homeserverUrl, token.accessToken)).toEqual({
			status: 200,
			userId: colleague.userId
		});
		expect(await fetchUserInfo(stack().homeserverUrl, randomUUID())).toEqual({
			status: 401,
			userId: null
		});
	});

	it('holds an HTTP pusher whose push gateway is on the host, and pushes it a message', async () => {
		const gateway = await startPushGateway();
		try {
			const colleague = await stack().registerUser('colleague');
			const writer = await stack().registerUser('writer');
			const pushkey = randomUUID();

			await colleague.setHttpPusher(APP_ID, pushkey, gateway.url);
			const roomId = await writer.createDirectChat(colleague.userId);
			await colleague.joinRoom(roomId);
			const eventId = await writer.sendText(roomId, 'Bonjour');

			expect(await colleague.fetchPushers()).toEqual([
				{ kind: 'http', appId: APP_ID, pushkey, url: gateway.url }
			]);
			expect(
				await waitForValue(async () => findPush(gateway, eventId), 'the push of the message')
			).toEqual({ eventId, roomId, pushkeys: [pushkey] });
		} finally {
			await gateway.close();
		}
	});
});

async function fetchUserInfo(
	homeserverUrl: string,
	accessToken: string
): Promise<{ status: number; userId: string | null }> {
	const url = new URL(`${homeserverUrl}/_matrix/federation/v1/openid/userinfo`);
	url.searchParams.set('access_token', accessToken);
	const response = await fetch(url);
	if (!response.ok) return { status: response.status, userId: null };
	return { status: response.status, userId: userInfo.parse(await response.json()).sub };
}

// A push gateway on the host, which keeps what the homeserver pushes and rejects no pushkey.
async function startPushGateway(): Promise<PushGateway> {
	const requests: string[] = [];
	const server = createServer((request, response) => {
		recordRequest(request, response, requests).catch(() => response.destroy());
	});
	server.listen(0, LISTEN_HOST_FOR_CONTAINERS);
	await once(server, 'listening');
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('No port was assigned');
	return {
		url: `http://${HOST_FROM_CONTAINERS}:${address.port}/_matrix/push/v1/notify`,
		requests,
		close: async () => {
			server.close();
			await once(server, 'close');
		}
	};
}

async function recordRequest(
	request: IncomingMessage,
	response: ServerResponse,
	requests: string[]
): Promise<void> {
	const chunks: Buffer[] = [];
	for await (const chunk of request) chunks.push(Buffer.from(chunk));
	requests.push(Buffer.concat(chunks).toString());
	response.writeHead(200, { 'content-type': 'application/json' }).end('{"rejected":[]}');
}

// The push of the event among those the gateway got, or null before it comes. A request that does
// not follow the Push Gateway API fails the wait with its parse error.
function findPush(gateway: PushGateway, eventId: string): Push | null {
	for (const body of gateway.requests) {
		const { notification } = pushRequest.parse(JSON.parse(body));
		if (notification.event_id === eventId) {
			return {
				eventId,
				roomId: notification.room_id ?? null,
				pushkeys: notification.devices.map(({ pushkey }) => pushkey)
			};
		}
	}
	return null;
}
