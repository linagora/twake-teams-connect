import type { IncomingMessage, OutgoingHttpHeaders } from 'node:http';

import {
	FILE_CONTENT_SECURITY_POLICY,
	SANDBOXED_PAGE_CONTENT_SECURITY_POLICY
} from '../infra/pages.js';
import { AUTHORITY_URL } from '../product/graph/client.js';
import { makeSimulatorUrl, type BridgePorts } from './bridges/ports.js';

// The head of the answer that a client gets.
export interface AnswerHead {
	readonly status: number;
	readonly headers: OutgoingHttpHeaders;
}

// The head of the answer that a client gets for a bridge's, or null when the bridge's answer is none
// that the client may get.
export type ShapeAnswer = (answer: IncomingMessage) => AnswerHead | null;

// A bridge's answer as it came, for the homeserver and the metrics, which no browser reads.
export const relayAnswer: ShapeAnswer = (answer) => ({
	status: answer.statusCode ?? 502,
	headers: answer.headers
});

// What a page or a file of a bridge needs to show, and nothing that acts on the origin it is served
// from: its type and size, the name a download takes, and the language its page is in.
const KEPT_HEADERS = [
	'content-type',
	'content-length',
	'content-disposition',
	'content-language',
	'vary'
] as const;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MICROSOFT_ORIGIN = new URL(AUTHORITY_URL).origin;

// The answer that a browser or Graph gets for a bridge's on the public listener. A bridge's pages and
// files are served from the origin of the console, so that the platform, not the bridge, decides what
// they may do there: the bridge's own policy, cookies and other headers stay out, and each answer goes
// with a policy of the platform's, in a sandbox. A redirect goes only where a bridge sends a person to
// sign in: Microsoft's sign-in, or the simulator's where the bridges play Teams with it.
export function makeBrowserAnswerShaper(ports: BridgePorts, simulatesTeams: boolean): ShapeAnswer {
	const redirectOrigins = new Set([MICROSOFT_ORIGIN]);
	if (simulatesTeams) redirectOrigins.add(new URL(makeSimulatorUrl(ports)).origin);
	return (answer) => {
		const status = answer.statusCode ?? 502;
		if (status < 200 || status > 599) return null;
		const headers: OutgoingHttpHeaders = {};
		for (const name of KEPT_HEADERS) {
			const value = answer.headers[name];
			if (value !== undefined) headers[name] = value;
		}
		if (REDIRECT_STATUSES.has(status)) {
			const location = readRedirect(answer.headers.location, redirectOrigins);
			if (location === null) return null;
			headers['location'] = location;
		}
		const isPage = readMediaType(headers['content-type']) === 'text/html';
		return {
			status,
			headers: {
				...headers,
				'content-security-policy': isPage
					? SANDBOXED_PAGE_CONTENT_SECURITY_POLICY
					: FILE_CONTENT_SECURITY_POLICY,
				...(isPage ? { 'x-frame-options': 'DENY' } : {}),
				'x-content-type-options': 'nosniff',
				'cache-control': 'no-store',
				'referrer-policy': 'no-referrer'
			}
		};
	};
}

// The address of a redirect, as a browser reads it, when it is under one of the origins, else null.
function readRedirect(location: string | undefined, origins: ReadonlySet<string>): string | null {
	if (location === undefined) return null;
	try {
		const target = new URL(location);
		return origins.has(target.origin) ? target.href : null;
	} catch {
		return null;
	}
}

function readMediaType(contentType: OutgoingHttpHeaders[string]): string {
	return typeof contentType === 'string'
		? (contentType.split(';')[0] ?? '').trim().toLowerCase()
		: '';
}
