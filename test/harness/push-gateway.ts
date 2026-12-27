import type { RunningNotificationService } from './notification-service.js';
import { PUSHER_APP_ID } from './pairing.js';
import { callService } from './service-process.js';

// The push gateway's path, where the homeserver calls it (spec #188).
const PUSH_GATEWAY_PATH = '/_matrix/push/v1/notify';

// The push gateway's answer: its status, and its body, JSON or nothing.
export interface PushAnswer {
	readonly status: number;
	readonly body: unknown;
}

// The answer to a push whose pushkey has a pairing, and to one whose pushkey has none, on which the
// homeserver drops the pusher.
export const ACCEPTED: PushAnswer = { status: 200, body: { rejected: [] } };

export function makeRejection(pushkey: string): PushAnswer {
	return { status: 200, body: { rejected: [pushkey] } };
}

// A push as the homeserver makes one for the pusher of the pushkey: the notification, and the one
// device Synapse v1.160.0 adds to it for that pusher (its HTTP pusher, read 2026-12-17).
export function makePush(pushkey: string, notification: object): object {
	const device = { app_id: PUSHER_APP_ID, pushkey, pushkey_ts: 1_765_900_000, data: {} };
	return { notification: { ...notification, devices: [device] } };
}

// Posts to the service's push gateway, as the homeserver does, the push or a body of the type.
export async function postPush(
	service: RunningNotificationService,
	push: object | string,
	contentType = 'application/json'
): Promise<PushAnswer> {
	const response = await callService(`${service.httpUrl}${PUSH_GATEWAY_PATH}`, {
		method: 'POST',
		headers: { 'content-type': contentType },
		body: typeof push === 'string' ? push : JSON.stringify(push)
	});
	const text = await response.text();
	return { status: response.status, body: text === '' ? null : JSON.parse(text) };
}
