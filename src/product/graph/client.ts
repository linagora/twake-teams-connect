import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

import { isCertificateClient, type ConfidentialClient } from '../../config.js';
import { readBodyUpTo } from '../../infra/body.js';
import { readField, summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import type { TeamsAppOperation } from '../../notification-service/product/port.js';
import { CLIENT_ASSERTION_TYPE, makeClientAssertion } from '../client-assertion.js';
import type { TeamsAdapter } from '../port.js';
import {
	findInvitationSetting,
	isAboutLicence,
	type CallFailure,
	type CallResult,
	type InvitationSetting
} from './protocol.js';

// The Microsoft identity platform, and Graph's v1.0 endpoint, where the run of 2026-12-05 made its
// calls.
export const AUTHORITY_URL = 'https://login.microsoftonline.com';
export const GRAPH_URL = 'https://graph.microsoft.com/v1.0';

// Graph validates both URLs of a subscription before it creates or renews it, waiting up to 10
// seconds for each (feasibility study, §4.4).
const REQUEST_TIMEOUT_MS = 30_000;

export interface MicrosoftDeps {
	readonly client: ConfidentialClient;
	readonly logger: Logger;
	// Where Microsoft's sign-in and Graph are, unless their public addresses above: a national
	// cloud's, or the simulator that plays them in the platform's tests.
	readonly authorityUrl?: string;
	readonly graphUrl?: string;
	// Told of each answer Microsoft gives, for what its body does not hold. It never sees a body, and
	// a Location only where a resource was created or an operation accepted.
	readonly observeAnswer?: (answer: ObservedAnswer) => void;
}

// A call is logged under the port's operation that made it, the bridge's, the notification
// service's, the platform's or the tenant setup run's, never with the id of a chat or a message: a
// Teams chat id looks like an email address.
export type Operation =
	keyof TeamsAdapter | TeamsAppOperation | 'readOrganization' | 'tenantSetup' | 'tenantSetupRun';

// What an answer shows beyond its body: its status, the id of the request that Graph gives in its
// headers, and, for a creation (201) or an accepted operation (202) alone, where the resource or its
// operation is, as a team's creation answers.
export interface ObservedAnswer {
	readonly operation: Operation;
	readonly status: number;
	readonly requestId: string | null;
	readonly location: string | null;
}

export interface Tokens {
	readonly accessToken: string;
	readonly refreshToken: string;
}

export type GraphMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

export interface GraphRequest {
	readonly method: GraphMethod;
	readonly path: string;
	readonly query?: Readonly<Record<string, string>>;
	readonly body?: object;
}

// The refresh token is in the answer because the sign-in asks for offline_access ("Only provided
// if offline_access scope was requested", OAuth 2.0 authorization code flow, 2026-12-05).
const tokensSchema = z
	.object({ access_token: z.string().min(1), refresh_token: z.string().min(1) })
	.transform((tokens): Tokens => ({
		accessToken: tokens.access_token,
		refreshToken: tokens.refresh_token
	}));

// The error codes the logs may carry: Graph's error code, or the token endpoint's error with its
// AADSTS numbers. Microsoft's messages and descriptions stay out: the bridge does not control their
// text. A Graph message is read for the words of the refusals that name a setting of the tenant, which
// become one of a few words of the bridge's own, and goes no further.
const errorCode = z.string().max(100);
const graphErrorSchema = z.object({
	error: z.object({ code: errorCode, message: z.string().max(2_000).optional().catch(undefined) })
});
const tokenErrorSchema = z.object({
	error: errorCode,
	error_codes: z.array(z.number()).max(10).optional()
});

const pageSchema = z.object({
	value: z.array(z.unknown()),
	'@odata.nextLink': z.string().optional()
});

// What a resource that holds content rather than JSON, such as a hosted content's $value, gives:
// its bytes, and their media type, which the content-type header specifies (Get chatMessage
// hostedContent, updated 2026-08-05, read 2026-12-06: docs/research/2026-12-06-media-both-ways.md,
// A.2).
export interface GraphContent {
	readonly bytes: Uint8Array;
	readonly contentType: string;
}

const contentSchema = z.object({ bytes: z.instanceof(Uint8Array), contentType: z.string().min(1) });

// How a successful answer's body is read: as JSON, or as content of at most so many bytes.
type BodyReading = 'json' | { readonly maxBytes: number };

// What a content's body is once it goes past the bytes the caller takes: the answer says no more.
const TOO_LARGE = Symbol('too large');

interface RawAnswer {
	readonly status: number;
	readonly body: unknown;
	readonly requestId: string | null;
	readonly retryAfterMs: number | null;
	readonly location: string | null;
	readonly challenge: string | null;
}

type NoAnswer = Extract<CallFailure, { readonly kind: 'unsent' | 'unanswered' }>;

// A request that met the system error of a DNS lookup or of a connection, or undici's connect
// timeout, never left the bridge; the addresses of a host tried in turn fail together, in an
// AggregateError. An abort at the timeout, or a socket closed, may come once Microsoft received the
// request (probe on Node 24.21, 2026-12-07).
const UNSENT_SYSCALLS: ReadonlySet<unknown> = new Set(['getaddrinfo', 'connect']);
const CONNECT_TIMEOUT_CODE = 'UND_ERR_CONNECT_TIMEOUT';

// How the app registration proves itself in a request to a token endpoint: its client secret, or
// an assertion its certificate's key signed for that endpoint, which Microsoft takes "anywhere a
// client secret would be used" (Microsoft identity platform certificate credentials, updated
// 2026-12-05, read 2026-12-18).
function makeClientCredentialParameters(
	client: ConfidentialClient,
	tokenEndpoint: string
): Readonly<Record<string, string>> {
	if (!isCertificateClient(client)) return { client_secret: client.clientSecret };
	return {
		client_assertion_type: CLIENT_ASSERTION_TYPE,
		client_assertion: makeClientAssertion(client.clientId, client.credential, tokenEndpoint)
	};
}

// The tenant's token endpoint, as a confidential client, for the scopes asked.
export async function fetchTokens(
	deps: MicrosoftDeps,
	operation: Operation,
	tenantId: string,
	scopes: readonly string[],
	grant: Readonly<Record<string, string>>
): Promise<CallResult<Tokens>> {
	return fetchTokenAnswer(deps, operation, tenantId, scopes, grant, tokensSchema);
}

// The tenant's token endpoint's answer to a confidential client, for the scopes asked, as the
// schema reads it.
export async function fetchTokenAnswer<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	tenantId: string,
	scopes: readonly string[],
	grant: Readonly<Record<string, string>>,
	schema: S
): Promise<CallResult<z.output<S>>> {
	const url = `${deps.authorityUrl ?? AUTHORITY_URL}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
	const body = new URLSearchParams({
		client_id: deps.client.clientId,
		...makeClientCredentialParameters(deps.client, url),
		scope: scopes.join(' '),
		...grant
	});
	const answer = await fetchRawAnswer(deps, operation, url, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});
	return normalizeAnswer(deps, operation, answer, schema);
}

export async function fetchGraph<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	request: GraphRequest,
	schema: S
): Promise<CallResult<z.output<S>>> {
	const url = makeGraphUrl(deps, request);
	const answer = await fetchRawGraphAnswer(deps, operation, accessToken, url, request);
	return normalizeAnswer(deps, operation, answer, schema);
}

// A resource's content, read no further than maxBytes: a body that declares more, or that goes past
// them as it is read, is a failure of kind tooLarge, which the caller never holds in memory.
export async function fetchGraphContent(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	request: GraphRequest,
	maxBytes: number
): Promise<CallResult<GraphContent>> {
	const url = makeGraphUrl(deps, request);
	const answer = await fetchRawGraphAnswer(deps, operation, accessToken, url, request, {
		maxBytes
	});
	return normalizeAnswer(deps, operation, answer, contentSchema);
}

// A drive item's content, which Graph answers with "a 302 Found response redirecting to a
// preauthenticated download URL for the file", adding: "You don't need to include an Authorization
// header when you access the download URL" (Download driveItem content, updated 2025-08-27, read
// 2026-12-12; run R3, 2026-12-12). The bridge follows the redirect itself, so that the link's token
// goes to Graph only; the download URL, which carries its own authorization, stays out of the logs.
// The file is read no further than maxBytes, whatever size its drive item gave before: its owner may
// change it between the two calls. The host of the download is not Graph, and the link's token never
// goes there: its 401 says nothing of the link's session, so it is an answer the bridge did not
// expect, where Graph's own 401 refuses the token.
export async function fetchGraphDownload(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	request: GraphRequest,
	maxBytes: number
): Promise<CallResult<GraphContent>> {
	const redirect = await fetchRawAnswer(deps, operation, makeGraphUrl(deps, request), {
		method: request.method,
		headers: { authorization: `Bearer ${accessToken}` },
		redirect: 'manual'
	});
	if (isNoAnswer(redirect)) return { ok: false, failure: redirect };
	const { status, location } = redirect;
	if (status !== 302 || location === null || !location.startsWith('https://')) {
		return normalizeAnswer(deps, operation, redirect, contentSchema);
	}
	const download = await fetchRawAnswer(deps, operation, location, { method: 'GET' }, { maxBytes });
	if (!isNoAnswer(download) && download.status === 401) {
		return reportUnexpected(deps, operation, download);
	}
	return normalizeAnswer(deps, operation, download, contentSchema);
}

// How fetchGraphItems reads the pages of a collection.
export interface PageReading<S extends z.ZodType> {
	// In a collection Graph sorts, an item past the range the caller wants means no later page
	// holds one it wants: the page that holds it is the last read.
	readonly isPastRange?: (item: z.output<S>) => boolean;
	// The wait before each next page, for a request whose rate Graph limits per user or per chat.
	readonly intervalMs?: number;
}

// The items of a Graph collection, page after page. A next page is followed only on Graph, the
// one host the link's token goes to: any other is an unexpected answer, not the end of the list.
export async function fetchGraphItems<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	request: GraphRequest,
	itemSchema: S,
	reading: PageReading<S> = {}
): Promise<CallResult<readonly z.output<S>[]>> {
	const { isPastRange = () => false, intervalMs = 0 } = reading;
	const items: z.output<S>[] = [];
	let url: string | null = makeGraphUrl(deps, request);
	while (url !== null) {
		const answer = await fetchRawGraphAnswer(deps, operation, accessToken, url, request);
		if (isNoAnswer(answer)) return { ok: false, failure: answer };
		const page = normalizeAnswer(deps, operation, answer, pageSchema);
		if (!page.ok) return page;
		const { value, '@odata.nextLink': nextLink = null } = page.value;
		const parsed = z.array(itemSchema).safeParse(value);
		if (!parsed.success) return reportUnexpected(deps, operation, answer);
		items.push(...parsed.data);
		if (parsed.data.some(isPastRange)) break;
		if (nextLink !== null && !nextLink.startsWith(`${deps.graphUrl ?? GRAPH_URL}/`)) {
			return reportUnexpected(deps, operation, answer);
		}
		if (nextLink !== null) await sleep(intervalMs);
		url = nextLink;
	}
	return { ok: true, value: items };
}

function makeGraphUrl(deps: MicrosoftDeps, request: GraphRequest): string {
	const query = Object.entries(request.query ?? {})
		.map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
		.join('&');
	return `${deps.graphUrl ?? GRAPH_URL}${request.path}${query === '' ? '' : `?${query}`}`;
}

async function fetchRawGraphAnswer(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	url: string,
	request: GraphRequest,
	reading: BodyReading = 'json'
): Promise<RawAnswer | NoAnswer> {
	return fetchRawAnswer(
		deps,
		operation,
		url,
		{
			method: request.method,
			headers: {
				authorization: `Bearer ${accessToken}`,
				...(request.body === undefined ? {} : { 'content-type': 'application/json' })
			},
			...(request.body === undefined ? {} : { body: JSON.stringify(request.body) })
		},
		reading
	);
}

// The statuses whose Location the observer sees. A redirect's stays out: a drive item's download
// answers 302 with a preauthenticated URL, which carries its own authorization and which this client
// keeps out of its logs (fetchGraphDownload).
const OBSERVED_LOCATION_STATUSES: ReadonlySet<number> = new Set([201, 202]);

// Microsoft's answer, or a log line when none came, which the deps' observer sees too.
async function fetchRawAnswer(
	deps: MicrosoftDeps,
	operation: Operation,
	url: string,
	init: RequestInit,
	reading: BodyReading = 'json'
): Promise<RawAnswer | NoAnswer> {
	const answer = await receiveAnswer(deps, operation, url, init, reading);
	if (!isNoAnswer(answer)) {
		deps.observeAnswer?.({
			operation,
			status: answer.status,
			requestId: answer.requestId,
			location: OBSERVED_LOCATION_STATUSES.has(answer.status) ? answer.location : null
		});
	}
	return answer;
}

// A refusal's body is JSON, whatever the resource.
async function receiveAnswer(
	deps: MicrosoftDeps,
	operation: Operation,
	url: string,
	init: RequestInit,
	reading: BodyReading
): Promise<RawAnswer | NoAnswer> {
	try {
		const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
		const body =
			reading !== 'json' && response.ok
				? await readContent(response, reading.maxBytes)
				: parseJson(await response.text());
		return {
			status: response.status,
			body,
			requestId: response.headers.get('request-id'),
			retryAfterMs: parseRetryAfterMs(response.headers.get('retry-after')),
			location: response.headers.get('location'),
			challenge: parseChallengeError(response.headers.get('www-authenticate'))
		};
	} catch (error: unknown) {
		const kind = isUnsent(error) ? 'unsent' : 'unanswered';
		deps.logger.warn({ operation, kind, error: summarizeError(error) }, 'microsoft did not answer');
		return { kind };
	}
}

function isNoAnswer(answer: RawAnswer | NoAnswer): answer is NoAnswer {
	return 'kind' in answer;
}

function isUnsent(error: unknown): boolean {
	const cause = readField(error, 'cause');
	if (readField(cause, 'code') === CONNECT_TIMEOUT_CODE) return true;
	const causes: readonly unknown[] = cause instanceof AggregateError ? cause.errors : [cause];
	return causes.length > 0 && causes.every((one) => UNSENT_SYSCALLS.has(readField(one, 'syscall')));
}

// Retry-After holds a number of seconds, as Graph gives it, or an HTTP date, which ends with GMT
// (RFC 9110, §5.6.7 and §10.2.3): anything else names no wait, since Date.parse reads a date into
// a number such as "1.5".
function parseRetryAfterMs(value: string | null): number | null {
	if (value === null) return null;
	const trimmed = value.trim();
	if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1_000;
	if (!trimmed.endsWith(' GMT')) return null;
	const date = Date.parse(trimmed);
	return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

// A Bearer challenge's error, as insufficient_claims in the claims challenge Microsoft shows:
// 'Bearer realm="", authorization_uri="https://login.microsoftonline.com/common/oauth2/authorize",
// error="insufficient_claims", claims="…"' (Claims challenges, updated 2026-12-05, read
// 2026-12-13). The claims themselves are left out, of the failure and of the logs.
function parseChallengeError(value: string | null): string | null {
	return value === null ? null : (/\berror="([^"]*)"/.exec(value)?.[1] ?? null);
}

// The answer the schema expects, or the failure; a refusal and an unexpected answer are logged.
function normalizeAnswer<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	answer: RawAnswer | NoAnswer,
	schema: S
): CallResult<z.output<S>> {
	if (isNoAnswer(answer)) return { ok: false, failure: answer };
	const { status, requestId, retryAfterMs, challenge } = answer;
	if (status < 200 || status > 299) {
		const error = describeError(answer.body);
		deps.logger.warn(
			{ operation, status, requestId, retryAfterMs, challenge, ...error },
			'microsoft refused a call'
		);
		const { errorCodes } = error;
		const code = error.code ?? null;
		const blockedBy = error.blockedBy ?? null;
		const namesLicence = error.namesLicence ?? false;
		return {
			ok: false,
			failure: {
				kind: 'answered',
				status,
				retryAfterMs,
				code,
				errorCodes,
				challenge,
				blockedBy,
				namesLicence
			}
		};
	}
	if (answer.body === TOO_LARGE) {
		deps.logger.warn({ operation, status, requestId }, 'microsoft gave a content past its bound');
		return { ok: false, failure: { kind: 'tooLarge' } };
	}
	const parsed = schema.safeParse(answer.body);
	return parsed.success
		? { ok: true, value: parsed.data }
		: reportUnexpected(deps, operation, answer);
}

function reportUnexpected(
	deps: MicrosoftDeps,
	operation: Operation,
	answer: RawAnswer
): CallResult<never> {
	deps.logger.warn(
		{ operation, status: answer.status, requestId: answer.requestId },
		'microsoft gave an unexpected answer'
	);
	return { ok: false, failure: { kind: 'unexpected' } };
}

// The error code Graph or the token endpoint answered, the token endpoint's numbered codes, the
// setting of the tenant that a Graph message names, and whether it names a licence: the logs keep that
// much of the message, whose text may name a person.
interface DescribedError {
	readonly code?: string;
	readonly errorCodes: readonly number[];
	readonly blockedBy?: InvitationSetting;
	readonly namesLicence?: true;
}

function describeError(body: unknown): DescribedError {
	const graph = graphErrorSchema.safeParse(body);
	if (graph.success) {
		const message = graph.data.error.message ?? '';
		const blockedBy = findInvitationSetting(message);
		return {
			code: graph.data.error.code,
			errorCodes: [],
			...(blockedBy === null ? {} : { blockedBy }),
			...(isAboutLicence(message) ? { namesLicence: true } : {})
		};
	}
	const token = tokenErrorSchema.safeParse(body);
	if (token.success) return { code: token.data.error, errorCodes: token.data.error_codes ?? [] };
	return { errorCodes: [] };
}

// The content's bytes, counted as they come, and the media type without its parameters, or an empty
// one, which the content's schema refuses.
async function readContent(
	response: Response,
	maxBytes: number
): Promise<GraphContent | typeof TOO_LARGE> {
	const [mediaType = ''] = (response.headers.get('content-type') ?? '').split(';');
	const bytes = await readBodyUpTo(response, maxBytes);
	return bytes === null ? TOO_LARGE : { bytes, contentType: mediaType.trim().toLowerCase() };
}

function parseJson(text: string): unknown {
	if (text === '') return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
