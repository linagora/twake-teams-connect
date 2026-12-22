import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import { z } from 'zod';

import {
	CLIENT_ASSERTION_TYPE,
	isValidClientAssertion
} from '../../../src/product/client-assertion.js';

// A fake of the Microsoft the run talks to: the authorize and admin consent pages, the token
// endpoint and the Graph calls of the tenant setup. It checks what the run sends, which is the
// wiring: the state and PKCE, the certificate credential, the bearer token of each call. It knows
// nothing of what Microsoft really does, which only the run against Microsoft shows.
//
// The test harness has a fake Microsoft of its own (test/harness/fake-microsoft.ts), which plays the
// Teams simulator's sign-in and consent pages for the platform's tests. This one is apart because
// the run needs what that one does not play and the product's simulator does not model: two apps
// with a certificate each, the PKCE and the login hint of the authorize request, per-person consents
// that decide the permissions of a token, ID tokens, and the tenant setup's Graph calls (service
// principals, invitations, assignments, teams, chats) with the permission each needs. Adding those to
// the simulator would put them in the product's code for the sake of one run.

export interface FakeApp {
	readonly clientId: string;
	readonly certificatePem: string;
	readonly redirectUris: readonly string[];
	// The delegated permissions the app's registration lists, which `.default` stands for.
	readonly scopes: readonly string[];
}

export interface Person {
	readonly tenantId: string;
	readonly userId: string;
	// What the ID token's claims also say: a name and a username, which the ID token claims reference
	// gives to an app that asked for `profile` (updated 2026-12-05, read 2026-12-22), and which the run
	// must never keep.
	readonly displayName: string;
	readonly address: string;
	// How long the token it gets lasts, in seconds: the fake's hour when unset.
	readonly tokenLifetimeSeconds?: number;
	// The permissions the person's consent covers: those asked, when unset.
	readonly consentedScopes?: readonly string[];
	// Permissions an earlier consent gave, which the token carries besides those asked, as Entra may
	// put into it every permission consented for the resource.
	readonly alreadyConsented?: readonly string[];
	// A token answer that leaves out its `scope`, which the authorization code flow page documents as
	// optional (updated 2026-12-05, read 2026-12-22).
	readonly omitsTokenScope?: boolean;
	// How the answer's `scope` names a permission of Graph: with Graph's address before it, as that
	// page's example response does (the default), or by its name alone.
	readonly tokenScopeStyle?: 'full-address' | 'plain';
}

// What the person does on the page a command opened, which the test scripts one page at a time.
export type PageDecision =
	| { readonly kind: 'signs-in'; readonly person: Person }
	| { readonly kind: 'consents'; readonly tenantId: string }
	| {
			readonly kind: 'refuses';
			readonly error: string;
			readonly description: string;
			// The `admin_consent` that the endpoint's error answer carries too (admin consent protocols,
			// updated 2026-12-05, read 2026-12-22).
			readonly adminConsent?: string;
	  };

export interface TokenRefusal {
	readonly error: string;
	readonly description: string;
	readonly codes: readonly number[];
}

export interface IssuedToken {
	// The access token, an opaque string as Microsoft asks clients to take it.
	readonly token: string;
	readonly idToken: string | null;
	readonly refreshToken: string | null;
	readonly person: Person;
	readonly clientId: string;
	// The permissions of Graph the token carries: what Graph's calls check.
	readonly scopes: readonly string[];
}

export interface RecordedRequest {
	readonly method: string;
	readonly path: string;
	readonly query: Readonly<Record<string, string>>;
	// The JSON body of a Graph call, or the form of a token request.
	readonly body: unknown;
	// The token a Graph call carried, as the fake issued it.
	readonly bearer: IssuedToken | null;
}

export interface FakeResponse {
	readonly status: number;
	readonly body?: unknown;
	readonly headers?: Readonly<Record<string, string>>;
}

export interface GraphCall {
	readonly method: string;
	readonly path: string;
	readonly query: Readonly<Record<string, string>>;
	readonly body: unknown;
	readonly bearer: IssuedToken | null;
}

export type GraphHandler = (call: GraphCall) => FakeResponse | null;

export interface FakeMicrosoft {
	readonly authorityUrl: string;
	readonly graphUrl: string;
	readonly requests: readonly RecordedRequest[];
	// The tokens and the codes the fake gave: what no output may hold.
	readonly issuedTokens: readonly IssuedToken[];
	readonly issuedCodes: readonly string[];
	decideNextPage(decision: PageDecision): void;
	refuseNextToken(refusal: TokenRefusal): void;
	// Adds the Graph calls a test is about; the first handler that answers one wins.
	handleGraph(handler: GraphHandler): void;
	// What went wrong in the fake itself, which it answered with a 500: the messages, once.
	takeFailures(): readonly string[];
	close(): Promise<void>;
}

interface Authorization {
	readonly clientId: string;
	readonly redirectUri: string;
	readonly challenge: string;
	readonly requested: readonly string[];
	readonly scopes: readonly string[];
	readonly person: Person;
}

const GRAPH_RESOURCE = 'https://graph.microsoft.com/';
const OPENID_SCOPES = ['openid', 'profile', 'email', 'offline_access'];

export async function startFakeMicrosoft(apps: readonly FakeApp[]): Promise<FakeMicrosoft> {
	const requests: RecordedRequest[] = [];
	const issuedTokens: IssuedToken[] = [];
	const issuedCodes: string[] = [];
	const decisions: PageDecision[] = [];
	const tokenRefusals: TokenRefusal[] = [];
	const graphHandlers: GraphHandler[] = [];
	const failures: string[] = [];
	const authorizations = new Map<string, Authorization>();
	let origin = '';

	const findApp = (clientId: string | undefined): FakeApp | undefined =>
		apps.find((app) => app.clientId === clientId);

	// Entra ignores "the port component" of a localhost redirect URI when it matches one (Redirect URI
	// best practices, updated 2026-12-18, read 2026-12-22).
	const isRegistered = (app: FakeApp, redirectUri: string): boolean => {
		const given = new URL(redirectUri);
		return app.redirectUris.some((registered) => {
			const wanted = new URL(registered);
			return (
				wanted.hostname === given.hostname &&
				wanted.pathname === given.pathname &&
				wanted.protocol === given.protocol
			);
		});
	};

	const expandScopes = (app: FakeApp, requested: readonly string[]): string[] =>
		requested
			.flatMap((scope) =>
				scope.endsWith('/.default') || scope === '.default' ? app.scopes : [scope]
			)
			.map((scope) => scope.replace(GRAPH_RESOURCE, ''))
			.filter((scope) => !OPENID_SCOPES.includes(scope));

	const redirect = (response: ServerResponse, url: URL): void => {
		response.writeHead(302, { location: url.toString() }).end();
	};

	const showAuthorizePage = (url: URL, response: ServerResponse): void => {
		const query = url.searchParams;
		const app = findApp(query.get('client_id') ?? undefined);
		const redirectUri = query.get('redirect_uri') ?? '';
		const state = query.get('state');
		const decision = decisions.shift();
		if (
			app === undefined ||
			decision === undefined ||
			!isRegistered(app, redirectUri) ||
			state === null
		) {
			// The fake's choice for a request it cannot place: an error page and no redirect, so that the
			// browser comes back nowhere. What Microsoft does for an address the app never registered is
			// for the run to show (step 5.2 of its protocol).
			response.writeHead(400, { 'content-type': 'text/plain' }).end('Error page');
			return;
		}
		const back = new URL(redirectUri);
		back.searchParams.set('state', state);
		if (decision.kind === 'refuses') {
			back.searchParams.set('error', decision.error);
			back.searchParams.set('error_description', decision.description);
			if (decision.adminConsent !== undefined) {
				back.searchParams.set('admin_consent', decision.adminConsent);
			}
			redirect(response, back);
			return;
		}
		if (decision.kind === 'consents') {
			back.searchParams.set('admin_consent', 'True');
			back.searchParams.set('tenant', decision.tenantId);
			back.searchParams.set('scope', GRAPH_RESOURCE + '.default');
			redirect(response, back);
			return;
		}
		const code = randomBytes(24).toString('base64url');
		issuedCodes.push(code);
		const requested = (query.get('scope') ?? '').split(' ').filter((scope) => scope !== '');
		const asked = expandScopes(app, requested).filter(
			(scope) =>
				decision.person.consentedScopes === undefined ||
				decision.person.consentedScopes.includes(scope)
		);
		authorizations.set(code, {
			clientId: app.clientId,
			redirectUri,
			challenge: query.get('code_challenge') ?? '',
			requested,
			scopes: [...new Set([...(decision.person.alreadyConsented ?? []), ...asked])],
			person: decision.person
		});
		back.searchParams.set('code', code);
		redirect(response, back);
	};

	const answerToken = (form: URLSearchParams, tokenUrl: string): FakeResponse => {
		const refusal = tokenRefusals.shift();
		if (refusal !== undefined) {
			return {
				status: 400,
				body: {
					error: refusal.error,
					error_description: refusal.description,
					error_codes: refusal.codes
				}
			};
		}
		const fail = (error: string): FakeResponse => ({
			status: 400,
			body: { error, error_description: 'AADSTS70000: The fake refuses.', error_codes: [70000] }
		});
		const authorization = authorizations.get(form.get('code') ?? '');
		const app = findApp(form.get('client_id') ?? undefined);
		if (
			authorization === undefined ||
			app === undefined ||
			authorization.clientId !== app.clientId
		) {
			return fail('invalid_grant');
		}
		authorizations.delete(form.get('code') ?? '');
		const assertion = form.get('client_assertion') ?? '';
		const isSigned =
			form.get('client_assertion_type') === CLIENT_ASSERTION_TYPE &&
			!form.has('client_secret') &&
			isValidClientAssertion(assertion, {
				clientId: app.clientId,
				certificate: new X509Certificate(app.certificatePem),
				isTokenEndpoint: (audience) => audience === tokenUrl
			});
		const verifier = form.get('code_verifier') ?? '';
		const isProven =
			createHash('sha256').update(verifier).digest('base64url') === authorization.challenge;
		if (!isSigned || !isProven || form.get('redirect_uri') !== authorization.redirectUri) {
			return fail('invalid_client');
		}
		const token = makeTokens(authorization, app);
		issuedTokens.push(token);
		const { person, requested } = authorization;
		const openIdScopes = requested.filter((scope) => OPENID_SCOPES.includes(scope));
		const style = person.tokenScopeStyle ?? 'full-address';
		return {
			status: 200,
			body: {
				token_type: 'Bearer',
				...(person.omitsTokenScope === true
					? {}
					: {
							scope: [
								...openIdScopes,
								...authorization.scopes.map((scope) =>
									style === 'plain' ? scope : GRAPH_RESOURCE + scope
								)
							].join(' ')
						}),
				expires_in: person.tokenLifetimeSeconds ?? 3599,
				access_token: token.token,
				// Only for an app that asked for openid, and for offline_access.
				...(token.idToken === null ? {} : { id_token: token.idToken }),
				...(token.refreshToken === null ? {} : { refresh_token: token.refreshToken })
			}
		};
	};

	const handle = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
		const url = new URL(request.url ?? '/', origin);
		const raw = await readBody(request);
		const method = request.method ?? 'GET';
		const query = Object.fromEntries(url.searchParams);
		if (
			url.pathname.endsWith('/oauth2/v2.0/authorize') ||
			url.pathname.endsWith('/v2.0/adminconsent')
		) {
			requests.push({ method, path: url.pathname, query, body: null, bearer: null });
			showAuthorizePage(url, response);
			return;
		}
		if (url.pathname.endsWith('/oauth2/v2.0/token')) {
			const form = new URLSearchParams(raw);
			requests.push({
				method,
				path: url.pathname,
				query,
				body: Object.fromEntries(form),
				bearer: null
			});
			send(response, answerToken(form, `${origin}${url.pathname}`));
			return;
		}
		if (url.pathname.startsWith('/v1.0/')) {
			const bearer = readBearer(request, issuedTokens);
			const body: unknown = raw === '' ? null : JSON.parse(raw);
			const path = decodeURIComponent(url.pathname.slice('/v1.0'.length));
			requests.push({ method, path, query, body, bearer });
			const call: GraphCall = { method, path, query, body, bearer };
			const answered =
				bearer === null
					? null
					: graphHandlers.map((handler) => handler(call)).find((one) => one !== null);
			send(
				response,
				bearer === null
					? { status: 401, body: { error: { code: 'InvalidAuthenticationToken' } } }
					: (answered ?? { status: 404, body: { error: { code: 'Request_ResourceNotFound' } } })
			);
			return;
		}
		response.writeHead(404).end();
	};

	const server = createServer((request, response) => {
		handle(request, response).catch((error: unknown) => {
			// A fake that breaks answers 500 and says so, for the test to find: it must not hang the run.
			failures.push(error instanceof Error ? `${error.name}: ${error.message}` : String(error));
			if (response.headersSent) response.end();
			else response.writeHead(500).end();
		});
	});

	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');
	origin = `http://127.0.0.1:${address.port}`;
	return {
		authorityUrl: origin,
		graphUrl: `${origin}/v1.0`,
		requests,
		issuedTokens,
		issuedCodes,
		decideNextPage: (decision) => decisions.push(decision),
		refuseNextToken: (refusal) => tokenRefusals.push(refusal),
		handleGraph: (handler) => graphHandlers.push(handler),
		takeFailures: () => failures.splice(0),
		close: () => closeServer(server)
	};
}

// The tokens of a code's redemption. The access token is opaque. The ID token comes to a request
// that asked for openid, with the account's `oid` and its name only if it asked for profile too,
// and the refresh token to one that asked for offline_access (ID token claims reference, updated
// 2026-12-05, read 2026-12-22).
function makeTokens(authorization: Authorization, app: FakeApp): IssuedToken {
	const { person, scopes, requested } = authorization;
	const now = Math.floor(Date.now() / 1_000);
	const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
	const idToken = requested.includes('openid')
		? `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
				iss: `https://login.microsoftonline.com/${person.tenantId}/v2.0`,
				aud: app.clientId,
				iat: now,
				nbf: now,
				exp: now + 3_599,
				tid: person.tenantId,
				sub: randomBytes(8).toString('hex'),
				...(requested.includes('profile')
					? { oid: person.userId, name: person.displayName, preferred_username: person.address }
					: {})
			})}.${randomBytes(32).toString('base64url')}`
		: null;
	return {
		token: randomBytes(64).toString('base64url'),
		idToken,
		refreshToken: requested.includes('offline_access')
			? randomBytes(48).toString('base64url')
			: null,
		person,
		clientId: app.clientId,
		scopes
	};
}

function readBearer(request: IncomingMessage, issued: readonly IssuedToken[]): IssuedToken | null {
	const header = request.headers.authorization ?? '';
	const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : null;
	return issued.find((one) => one.token === token) ?? null;
}

function send(response: ServerResponse, answer: FakeResponse): void {
	const body = answer.body === undefined ? '' : JSON.stringify(answer.body);
	response
		.writeHead(answer.status, {
			'content-type': 'application/json',
			'request-id': randomUUID(),
			...answer.headers
		})
		.end(body);
}

async function readBody(request: IncomingMessage): Promise<string> {
	const chunks: Buffer[] = [];
	for await (const chunk of request)
		chunks.push(Buffer.from(z.instanceof(Uint8Array).parse(chunk)));
	return Buffer.concat(chunks).toString('utf8');
}

function closeServer(server: Server): Promise<void> {
	return new Promise<void>((resolve) => {
		server.close(() => resolve());
		server.closeAllConnections();
	});
}
