import { TWAKE_CHAT_ORIGIN, type RunningNotificationService } from './notification-service.js';
import { callService } from './service-process.js';

// A call to a route of the Twake Chat web client's pages: a post unless it names another method, its
// body, as JSON unless it names another type, from the client's origin unless it names another, or
// none.
export interface ClientRequest {
	readonly method?: 'POST' | 'DELETE';
	readonly body: string;
	readonly contentType?: string;
	readonly origin?: string | null;
}

// A route's answer, as a page's script reads it: its body is JSON or nothing, and the origin it
// allows, which a browser checks before the script may read it.
export interface ClientAnswer {
	readonly status: number;
	readonly body: unknown;
	readonly allowedOrigin: string | null;
	readonly cacheControl: string | null;
}

export interface PreflightAnswer {
	readonly status: number;
	readonly allowedOrigin: string | null;
	readonly allowedMethods: string | null;
	readonly allowedHeaders: string | null;
}

// What the client's pages read of an answer that says nothing but its status.
export function makeStatusAlone(status: number): ClientAnswer {
	return { status, body: null, allowedOrigin: TWAKE_CHAT_ORIGIN, cacheControl: 'no-store' };
}

// What any other origin gets, which no browser lets it read.
export const FORBIDDEN: ClientAnswer = { ...makeStatusAlone(403), allowedOrigin: null };

export async function callClientRoute(
	service: RunningNotificationService,
	path: string,
	{
		method = 'POST',
		body,
		contentType = 'application/json',
		origin = TWAKE_CHAT_ORIGIN
	}: ClientRequest
): Promise<ClientAnswer> {
	const response = await callService(`${service.httpUrl}${path}`, {
		method,
		headers: { 'content-type': contentType, ...(origin === null ? {} : { origin }) },
		body
	});
	const text = await response.text();
	return {
		status: response.status,
		body: text === '' ? null : JSON.parse(text),
		allowedOrigin: response.headers.get('access-control-allow-origin'),
		cacheControl: response.headers.get('cache-control')
	};
}

// What a browser asks before a page's script calls the route from the origin, and what the answer
// allows.
export async function requestPreflight(
	service: RunningNotificationService,
	path: string,
	origin: string
): Promise<PreflightAnswer> {
	const response = await callService(`${service.httpUrl}${path}`, {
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
