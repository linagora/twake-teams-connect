import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

import type { MicrosoftClient } from '../../config.js';
import { summarizeError } from '../../infra/errors.js';
import type { Logger } from '../../infra/logger.js';
import { SIGN_IN_SCOPES, type TeamsAdapter } from '../port.js';

// The Microsoft identity platform, and Graph's v1.0 endpoint, where the run of 2026-12-05 made its
// calls.
export const AUTHORITY_URL = 'https://login.microsoftonline.com';
const GRAPH_URL = 'https://graph.microsoft.com/v1.0';

// Graph validates both URLs of a subscription before it creates or renews it, waiting up to 10
// seconds for each (feasibility study, §4.4).
const REQUEST_TIMEOUT_MS = 30_000;

export interface MicrosoftDeps {
	readonly client: MicrosoftClient;
	readonly logger: Logger;
}

// A call is logged under the port's operation that made it, never with the id of a chat or a
// message: a Teams chat id looks like an email address.
export type Operation = keyof TeamsAdapter;

// The answer a call expected, or else the status Microsoft gave, null when no answer came or when
// it could not be read.
export type MicrosoftAnswer<T> =
	{ readonly ok: true; readonly value: T } | { readonly ok: false; readonly status: number | null };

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
// text.
const errorCode = z.string().max(100);
const graphErrorSchema = z.object({ error: z.object({ code: errorCode }) });
const tokenErrorSchema = z.object({
	error: errorCode,
	error_codes: z.array(z.number()).max(10).optional()
});

const pageSchema = z.object({
	value: z.array(z.unknown()),
	'@odata.nextLink': z.string().optional()
});

interface RawAnswer {
	readonly status: number;
	readonly body: unknown;
	readonly requestId: string | null;
}

// The tenant's token endpoint, as a confidential client, for the scopes the sign-in asked for.
export async function fetchTokens(
	deps: MicrosoftDeps,
	operation: Operation,
	tenantId: string,
	grant: Readonly<Record<string, string>>
): Promise<MicrosoftAnswer<Tokens>> {
	const url = `${AUTHORITY_URL}/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
	const body = new URLSearchParams({
		client_id: deps.client.clientId,
		client_secret: deps.client.clientSecret,
		scope: SIGN_IN_SCOPES.join(' '),
		...grant
	});
	const answer = await fetchRawAnswer(deps, operation, url, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body
	});
	return normalizeAnswer(deps, operation, answer, tokensSchema);
}

export async function fetchGraph<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	request: GraphRequest,
	schema: S
): Promise<MicrosoftAnswer<z.output<S>>> {
	const url = makeGraphUrl(request);
	const answer = await fetchRawGraphAnswer(deps, operation, accessToken, url, request);
	return normalizeAnswer(deps, operation, answer, schema);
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
): Promise<MicrosoftAnswer<readonly z.output<S>[]>> {
	const { isPastRange = () => false, intervalMs = 0 } = reading;
	const items: z.output<S>[] = [];
	let url: string | null = makeGraphUrl(request);
	while (url !== null) {
		const answer = await fetchRawGraphAnswer(deps, operation, accessToken, url, request);
		const page = normalizeAnswer(deps, operation, answer, pageSchema);
		if (!page.ok) return page;
		const { value, '@odata.nextLink': nextLink = null } = page.value;
		const parsed = z.array(itemSchema).safeParse(value);
		if (!parsed.success) return reportUnexpected(deps, operation, answer);
		items.push(...parsed.data);
		if (parsed.data.some(isPastRange)) break;
		if (nextLink !== null && !nextLink.startsWith(`${GRAPH_URL}/`)) {
			return reportUnexpected(deps, operation, answer);
		}
		if (nextLink !== null) await sleep(intervalMs);
		url = nextLink;
	}
	return { ok: true, value: items };
}

function makeGraphUrl(request: GraphRequest): string {
	const query = Object.entries(request.query ?? {})
		.map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
		.join('&');
	return `${GRAPH_URL}${request.path}${query === '' ? '' : `?${query}`}`;
}

async function fetchRawGraphAnswer(
	deps: MicrosoftDeps,
	operation: Operation,
	accessToken: string,
	url: string,
	request: GraphRequest
): Promise<RawAnswer | null> {
	return fetchRawAnswer(deps, operation, url, {
		method: request.method,
		headers: {
			authorization: `Bearer ${accessToken}`,
			...(request.body === undefined ? {} : { 'content-type': 'application/json' })
		},
		...(request.body === undefined ? {} : { body: JSON.stringify(request.body) })
	});
}

// Null, and a log line, when no answer came.
async function fetchRawAnswer(
	deps: MicrosoftDeps,
	operation: Operation,
	url: string,
	init: RequestInit
): Promise<RawAnswer | null> {
	try {
		const response = await fetch(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
		const text = await response.text();
		return {
			status: response.status,
			body: parseJson(text),
			requestId: response.headers.get('request-id')
		};
	} catch (error: unknown) {
		deps.logger.warn({ operation, error: summarizeError(error) }, 'microsoft did not answer');
		return null;
	}
}

// The answer the schema expects, or the failure; a refusal and an unexpected answer are logged.
function normalizeAnswer<S extends z.ZodType>(
	deps: MicrosoftDeps,
	operation: Operation,
	answer: RawAnswer | null,
	schema: S
): MicrosoftAnswer<z.output<S>> {
	if (answer === null) return { ok: false, status: null };
	if (answer.status < 200 || answer.status > 299) {
		deps.logger.warn(
			{
				operation,
				status: answer.status,
				requestId: answer.requestId,
				...describeError(answer.body)
			},
			'microsoft refused a call'
		);
		return { ok: false, status: answer.status };
	}
	const parsed = schema.safeParse(answer.body);
	return parsed.success
		? { ok: true, value: parsed.data }
		: reportUnexpected(deps, operation, answer);
}

function reportUnexpected(
	deps: MicrosoftDeps,
	operation: Operation,
	answer: RawAnswer | null
): MicrosoftAnswer<never> {
	deps.logger.warn(
		{ operation, status: answer?.status ?? null, requestId: answer?.requestId ?? null },
		'microsoft gave an unexpected answer'
	);
	return { ok: false, status: null };
}

function describeError(body: unknown): Readonly<Record<string, string | readonly number[]>> {
	const graph = graphErrorSchema.safeParse(body);
	if (graph.success) return { code: graph.data.error.code };
	const token = tokenErrorSchema.safeParse(body);
	if (token.success) return { code: token.data.error, errorCodes: token.data.error_codes ?? [] };
	return {};
}

function parseJson(text: string): unknown {
	if (text === '') return null;
	try {
		return JSON.parse(text);
	} catch {
		return null;
	}
}
