import { TWAKE_CHAT_ORIGIN, type RunningNotificationService } from './notification-service.js';

export interface PairingRequest {
	readonly teamsToken: string;
	readonly openIdToken: string;
}

// A post to the pairing route: its body, as JSON unless the post names another type, from the
// Twake Chat web client's origin unless it names another, or none.
export interface PairingPost {
	readonly body: string;
	readonly contentType?: string;
	readonly origin?: string | null;
}

// The pairing route's answer, as the tab's script reads it: its body is JSON or nothing, and the
// origin it allows, which a browser checks before the script may read it.
export interface PairingAnswer {
	readonly status: number;
	readonly body: unknown;
	readonly allowedOrigin: string | null;
}

export interface PreflightAnswer {
	readonly status: number;
	readonly allowedOrigin: string | null;
	readonly allowedMethods: string | null;
	readonly allowedHeaders: string | null;
}

// Asks the service to pair, as the tab does from the Twake Chat web client's origin unless the
// request names another, or none.
export async function requestPairing(
	service: RunningNotificationService,
	request: PairingRequest,
	origin: string | null = TWAKE_CHAT_ORIGIN
): Promise<PairingAnswer> {
	const body = JSON.stringify({
		teams_token: request.teamsToken,
		openid_token: request.openIdToken
	});
	return postToPairingRoute(service, { body, origin });
}

export async function postToPairingRoute(
	service: RunningNotificationService,
	{ body, contentType = 'application/json', origin = TWAKE_CHAT_ORIGIN }: PairingPost
): Promise<PairingAnswer> {
	const response = await fetch(`${service.httpUrl}/pairings`, {
		method: 'POST',
		headers: { 'content-type': contentType, ...(origin === null ? {} : { origin }) },
		body
	});
	const text = await response.text();
	return {
		status: response.status,
		body: text === '' ? null : JSON.parse(text),
		allowedOrigin: response.headers.get('access-control-allow-origin')
	};
}

// What a browser asks before the tab's script posts to the pairing route from the origin, and
// what the answer allows.
export async function requestPairingPreflight(
	service: RunningNotificationService,
	origin: string
): Promise<PreflightAnswer> {
	const response = await fetch(`${service.httpUrl}/pairings`, {
		method: 'OPTIONS',
		headers: {
			origin,
			'access-control-request-method': 'POST',
			'access-control-request-headers': 'content-type'
		}
	});
	return {
		status: response.status,
		allowedOrigin: response.headers.get('access-control-allow-origin'),
		allowedMethods: response.headers.get('access-control-allow-methods'),
		allowedHeaders: response.headers.get('access-control-allow-headers')
	};
}
