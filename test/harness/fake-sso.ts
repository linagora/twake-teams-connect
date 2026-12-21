import { createHash, randomUUID } from 'node:crypto';
import { fastify } from 'fastify';
import { decodeJwt, exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from 'jose';

import { escapeHtml } from '../../src/infra/html.js';
import { makeToken } from './bridge-process.js';
import { LISTEN_HOST_FOR_CONTAINERS } from './synapse.js';

// A fake of Twake's single sign-on, which is LemonLDAP::NG, as the platform's console meets it on
// the development platform (read on 2026-12-20, docs/decisions.md): the console's public client,
// whose access tokens carry its id as their audience and whose sessions end by back-channel logout,
// and the platform's confidential client, which only introspects. `sub` is the person's address, as
// LemonLDAP's `UserIDAttr` is `mail`, unless a test gives another, and the access tokens outlive the SSO session, as LemonLDAP's
// do: only the back-channel logout tells the platform that a session ended.
//
// A test in the platform's own process drives it through this interface, with no browser: it signs a
// person in, ends their sessions, and forges the tokens the platform must refuse. A browser signs in
// as the console does, with the authorization code and PKCE, at a page that offers the people it was
// given, and a process that starts the fake for a browser's journeys drives it over HTTP, at
// /control (docs/architecture.md).
export interface FakeSso {
	// Where the platform and the browsers reach it, and what its discovery document calls itself.
	readonly issuer: string;
	readonly consoleClientId: string;
	readonly platformClientId: string;
	readonly platformClientSecret: string;
	// The introspections it answered, for a test that shows what the platform did not ask again.
	readonly introspections: number;
	// The platform the console is served from, once it is known: where the SSO sends the sessions'
	// back-channel logouts, `<public URL>/console/api/backchannel-logout`, and where it sends the
	// browsers back, the console's callback and its home.
	registerConsole(publicUrl: string): void;
	// The sign-in page offers one more person, as the SSO knows one more: a journey makes the
	// organization admin it needs.
	addPerson(person: FakePerson): void;
	// Signs a person in as the console's client would, and gives the session and its access token.
	signIn(person: FakePerson, options?: SignInOptions): FakeSignIn;
	// Ends a token's life at the SSO, as an administrator revokes it.
	revokeToken(accessToken: string): void;
	// Posts a session's back-channel logout to the console, and gives its answer's status, while the
	// session lasts at the SSO.
	sendBackChannelLogout(sessionId: string): Promise<number>;
	// A session ends, as when the person signs out of Twake in another application: the SSO posts a
	// back-channel logout for it to the console, and gives the console's answer's status. The
	// session's access tokens stay active at the SSO.
	endSession(sessionId: string): Promise<number>;
	// Each session of a person ends so, and the answers' statuses come in order.
	endSessions(email: string): Promise<readonly number[]>;
	// A logout token, signed as the SSO signs them unless the options say otherwise.
	makeLogoutToken(options?: LogoutTokenOptions): Promise<string>;
	// While it is not available, every endpoint answers 503, discovery included.
	setAvailable(available: boolean): void;
	close(): Promise<void>;
}

export interface FakePerson {
	readonly email: string;
	readonly name: string;
	// The subject the SSO gives the person: their address, as LemonLDAP's `UserIDAttr` is `mail`,
	// unless a test needs it told apart from the address.
	readonly subject?: string;
	// The SSO fails when the platform asks about this person's tokens, as when its own directory is
	// out of reach, so that the console shows its page for a platform that cannot tell who signs in.
	readonly unreachable?: boolean;
}

export interface SignInOptions {
	// The access token's audience, the console's client unless a test gives another.
	readonly audience?: string | readonly string[];
	readonly lifetimeSeconds?: number;
	// A session the person already has: a second access token for it.
	readonly sessionId?: string;
	// Claims the SSO's userinfo leaves out, as a client the SSO's team set up without them.
	readonly omitClaims?: readonly ('sid' | 'email')[];
	// The subject the SSO's introspection gives, where it is not the one its userinfo gives.
	readonly introspectedSubject?: string;
}

export interface FakeSignIn {
	readonly accessToken: string;
	readonly sessionId: string;
}

export interface LogoutTokenOptions {
	readonly sessionId?: string;
	readonly audience?: string;
	readonly issuer?: string;
	// Signed with a key the SSO does not publish.
	readonly signedWithAnotherKey?: boolean;
	readonly omitEvents?: boolean;
	// The events, where they are not the back-channel logout's, an empty object.
	readonly events?: Readonly<Record<string, unknown>>;
	readonly omitSessionId?: boolean;
	// An ID token's claim, which a logout token must not carry.
	readonly nonce?: string;
	readonly expiresInSeconds?: number;
}

interface FakeSession {
	readonly id: string;
	readonly person: FakePerson;
}

interface IssuedToken {
	readonly session: FakeSession;
	readonly audience: string | readonly string[];
	readonly issuedAtMs: number;
	readonly expiresAtMs: number;
	readonly omitClaims: readonly ('sid' | 'email')[];
	readonly introspectedSubject: string | undefined;
	active: boolean;
}

// What the authorization endpoint asks of the console's client, and the code answers with.
interface AuthorizationCode {
	readonly session: FakeSession;
	readonly redirectUri: string;
	readonly codeChallenge: string;
	readonly expiresAtMs: number;
}

const BACKCHANNEL_LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const KEY_ID = 'fake-sso-key';
const CONSOLE_CLIENT_ID = 'teams-connect-console';
const PLATFORM_CLIENT_ID = 'teams-connect-platform';
// The cookie of a browser's session, and the one a journey sets to have its next sign-in refused.
const SESSION_COOKIE = 'sso_session';
const REFUSAL_COOKIE = 'sso_refuse';
const ACCESS_TOKEN_LIFETIME_SECONDS = 3600;
const CODE_LIFETIME_MS = 60_000;

function getSubject(person: FakePerson): string {
	return person.subject ?? person.email;
}

export interface FakeSsoOptions {
	// The name the issuer carries: a browser signs in over plain HTTP only on a localhost name, and
	// the platform's own checks take the loopback address.
	readonly hostname?: 'localhost' | '127.0.0.1';
	// The people the sign-in page offers.
	readonly persons?: readonly FakePerson[];
	// The address it listens on: every address on Linux by default, where a container reaches it.
	readonly listenHost?: string;
}

export async function startFakeSso(options: FakeSsoOptions = {}): Promise<FakeSso> {
	const hostname = options.hostname ?? '127.0.0.1';
	const consoleClientId = CONSOLE_CLIENT_ID;
	const platformClientId = PLATFORM_CLIENT_ID;
	const platformClientSecret = makeToken();
	const signingKeys = await generateKeyPair('RS256', { extractable: true });
	const otherKeys = await generateKeyPair('RS256', { extractable: true });
	const publicJwk: JWK = {
		...(await exportJWK(signingKeys.publicKey)),
		kid: KEY_ID,
		alg: 'RS256'
	};
	const persons = new Map<string, FakePerson>(
		(options.persons ?? []).map((person) => [person.email, person])
	);
	const sessions = new Map<string, FakeSession>();
	const tokens = new Map<string, IssuedToken>();
	const codes = new Map<string, AuthorizationCode>();
	let introspections = 0;
	let available = true;
	let issuer = '';
	let consoleUris: { redirectUri: string; homeUri: string; logoutUri: string } | null = null;

	const app = fastify({ logger: false });
	// The browser calls discovery, the keys, the token endpoint and userinfo from another origin.
	app.addHook('onRequest', async (request, reply) => {
		void reply.header('access-control-allow-origin', '*');
		if (request.method === 'OPTIONS') {
			return reply
				.code(204)
				.headers({
					'access-control-allow-headers': 'authorization, content-type',
					'access-control-allow-methods': 'GET, POST, OPTIONS'
				})
				.send();
		}
		if (!available) return reply.code(503).send({ error: 'temporarily_unavailable' });
		return undefined;
	});
	app.addContentTypeParser(
		'application/x-www-form-urlencoded',
		{ parseAs: 'string' },
		(_request, body, done) => {
			done(null, Object.fromEntries(new URLSearchParams(body as string)));
		}
	);

	app.get('/.well-known/openid-configuration', async (_request, reply) => {
		return reply.send({
			issuer,
			authorization_endpoint: `${issuer}/authorize`,
			token_endpoint: `${issuer}/token`,
			userinfo_endpoint: `${issuer}/userinfo`,
			introspection_endpoint: `${issuer}/introspect`,
			end_session_endpoint: `${issuer}/logout`,
			jwks_uri: `${issuer}/jwks`,
			response_types_supported: ['code'],
			grant_types_supported: ['authorization_code'],
			subject_types_supported: ['public'],
			id_token_signing_alg_values_supported: ['RS256'],
			token_endpoint_auth_methods_supported: ['client_secret_basic', 'none'],
			introspection_endpoint_auth_methods_supported: ['client_secret_basic'],
			code_challenge_methods_supported: ['S256'],
			scopes_supported: ['openid', 'email', 'profile'],
			backchannel_logout_supported: true,
			backchannel_logout_session_supported: true
		});
	});
	app.get('/jwks', async (_request, reply) => {
		return reply.send({ keys: [publicJwk] });
	});

	// The platform's confidential client, with its credentials as Basic gives them, which the SSO
	// reads as they are: LemonLDAP decodes a percent-encoded id and secret only from 2.23.
	const hasPlatformCredentials = (header: string | undefined): boolean => {
		const given = /^Basic (.+)$/.exec(header ?? '')?.[1];
		if (given === undefined) return false;
		return (
			Buffer.from(given, 'base64').toString('utf8') ===
			`${platformClientId}:${platformClientSecret}`
		);
	};
	const findActiveToken = (accessToken: string): IssuedToken | null => {
		const issued = tokens.get(accessToken);
		return issued?.active === true && issued.expiresAtMs > Date.now() ? issued : null;
	};

	app.post<{ Body: Record<string, string> | undefined }>('/introspect', async (request, reply) => {
		if (!hasPlatformCredentials(request.headers.authorization)) {
			return reply.code(401).send({ error: 'invalid_client' });
		}
		introspections += 1;
		const issued = findActiveToken(request.body?.['token'] ?? '');
		if (issued === null) return reply.send({ active: false });
		if (issued.session.person.unreachable === true) {
			return reply.code(503).send({ error: 'temporarily_unavailable' });
		}
		return reply.send({
			active: true,
			scope: 'openid email profile',
			client_id: consoleClientId,
			token_type: 'Bearer',
			iss: issuer,
			sub: issued.introspectedSubject ?? getSubject(issued.session.person),
			aud: issued.audience,
			iat: Math.floor(issued.issuedAtMs / 1000),
			exp: Math.floor(issued.expiresAtMs / 1000)
		});
	});

	app.get('/userinfo', async (request, reply) => {
		const given = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
		const issued = given === undefined ? null : findActiveToken(given);
		if (issued === null) {
			return reply
				.code(401)
				.header('www-authenticate', 'Bearer error="invalid_token"')
				.send({ error: 'invalid_token' });
		}
		const { person, id } = issued.session;
		const claims: Record<string, unknown> = {
			sub: getSubject(person),
			sid: id,
			email: person.email,
			name: person.name,
			preferred_username: person.email.split('@')[0]
		};
		for (const claim of issued.omitClaims) Reflect.deleteProperty(claims, claim);
		return reply.send(claims);
	});

	const signLogoutToken = async (logoutOptions: LogoutTokenOptions): Promise<string> => {
		const claims: Record<string, unknown> = {
			jti: randomUUID(),
			...(logoutOptions.omitEvents === true
				? {}
				: { events: logoutOptions.events ?? { [BACKCHANNEL_LOGOUT_EVENT]: {} } }),
			...(logoutOptions.omitSessionId === true
				? {}
				: { sid: logoutOptions.sessionId ?? randomUUID() }),
			...(logoutOptions.nonce === undefined ? {} : { nonce: logoutOptions.nonce })
		};
		const key: CryptoKey =
			logoutOptions.signedWithAnotherKey === true ? otherKeys.privateKey : signingKeys.privateKey;
		const token = new SignJWT(claims)
			.setProtectedHeader({ alg: 'RS256', typ: 'logout+jwt', kid: KEY_ID })
			.setIssuer(logoutOptions.issuer ?? issuer)
			.setAudience(logoutOptions.audience ?? consoleClientId)
			.setIssuedAt();
		if (logoutOptions.expiresInSeconds !== undefined) {
			token.setExpirationTime(Math.floor(Date.now() / 1000) + logoutOptions.expiresInSeconds);
		}
		return token.sign(key);
	};

	const sendBackChannelLogout = async (sessionId: string): Promise<number> => {
		if (consoleUris === null) throw new Error('No console is registered with the SSO');
		const answer = await fetch(consoleUris.logoutUri, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ logout_token: await signLogoutToken({ sessionId }) })
		});
		return answer.status;
	};
	const endSession = async (sessionId: string): Promise<number> => {
		if (!sessions.delete(sessionId)) throw new Error('No such session at the SSO');
		return sendBackChannelLogout(sessionId);
	};
	const endSessionsOf = async (email: string): Promise<readonly number[]> => {
		const ended = [...sessions.values()].filter((session) => session.person.email === email);
		const statuses: number[] = [];
		for (const session of ended) statuses.push(await endSession(session.id));
		return statuses;
	};
	const issueAccessToken = (session: FakeSession, signInOptions: SignInOptions): string => {
		const accessToken = makeToken();
		const issuedAtMs = Date.now();
		tokens.set(accessToken, {
			session,
			audience: signInOptions.audience ?? consoleClientId,
			issuedAtMs,
			expiresAtMs:
				issuedAtMs + (signInOptions.lifetimeSeconds ?? ACCESS_TOKEN_LIFETIME_SECONDS) * 1000,
			omitClaims: signInOptions.omitClaims ?? [],
			introspectedSubject: signInOptions.introspectedSubject,
			active: true
		});
		return accessToken;
	};
	const startSession = (person: FakePerson): FakeSession => {
		const session = { id: randomUUID(), person };
		sessions.set(session.id, session);
		return session;
	};

	// The browser's sign-in, as the console makes it: authorization code with PKCE (S256), at a page
	// that offers the people the fake was given.
	const readSessionCookie = (cookie: string | undefined): FakeSession | null => {
		const id = new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]+)`).exec(cookie ?? '')?.[1];
		return id === undefined ? null : (sessions.get(id) ?? null);
	};
	const makeRedirectUrl = (
		uri: string,
		parameters: Readonly<Record<string, string | undefined>>
	): string => {
		const url = new URL(uri);
		for (const [name, value] of Object.entries(parameters)) {
			if (value !== undefined) url.searchParams.set(name, value);
		}
		return url.toString();
	};
	const renderLoginPage = (query: Readonly<Record<string, string>>): string => {
		const hidden = Object.entries(query)
			.map(
				([name, value]) =>
					`<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`
			)
			.join('\n');
		const buttons = [...persons.values()]
			.map(
				(person) =>
					`<li><button type="submit" name="email" value="${escapeHtml(person.email)}" data-testid="person-${escapeHtml(person.email)}">Sign in as ${escapeHtml(person.name)}</button></li>`
			)
			.join('\n');
		return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Twake sign-in (fake)</title></head>
<body>
<main data-testid="sso-login">
<h1>Twake sign-in (fake)</h1>
<form method="post" action="/authorize/login">
${hidden}
<ul>
${buttons}
</ul>
</form>
</main>
</body>
</html>
`;
	};

	app.get<{ Querystring: Record<string, string> }>('/authorize', async (request, reply) => {
		const query = request.query;
		const redirectUri = query['redirect_uri'] ?? '';
		if (
			query['client_id'] !== consoleClientId ||
			consoleUris === null ||
			redirectUri !== consoleUris.redirectUri
		) {
			return reply.code(400).type('text/plain').send('Unknown client or redirect URI');
		}
		const fail = (error: string) =>
			reply.redirect(makeRedirectUrl(redirectUri, { error, state: query['state'] }), 302);
		// A browser that carries the cookie is refused once: a journey's own, among those that run at once.
		if (new RegExp(`(?:^|; )${REFUSAL_COOKIE}=`).test(request.headers.cookie ?? '')) {
			void reply.header('set-cookie', `${REFUSAL_COOKIE}=; Path=/; Max-Age=0`);
			return fail('access_denied');
		}
		if (
			query['response_type'] !== 'code' ||
			query['code_challenge_method'] !== 'S256' ||
			query['code_challenge'] === undefined
		) {
			return fail('invalid_request');
		}
		const session = readSessionCookie(request.headers.cookie);
		if (session === null) {
			if (query['prompt'] === 'none') return fail('login_required');
			return reply
				.type('text/html; charset=utf-8')
				.header('cache-control', 'no-store')
				.send(renderLoginPage(query));
		}
		const code = makeToken();
		codes.set(code, {
			session,
			redirectUri,
			codeChallenge: query['code_challenge'],
			expiresAtMs: Date.now() + CODE_LIFETIME_MS
		});
		return reply.redirect(makeRedirectUrl(redirectUri, { code, state: query['state'] }), 302);
	});

	app.post<{ Body: Record<string, string> | undefined }>(
		'/authorize/login',
		async (request, reply) => {
			const { email, ...query } = request.body ?? {};
			const person = persons.get(email ?? '');
			if (person === undefined) return reply.code(400).type('text/plain').send('Unknown person');
			const session = startSession(person);
			return reply
				.header('set-cookie', `${SESSION_COOKIE}=${session.id}; Path=/; HttpOnly; SameSite=Lax`)
				.redirect(makeRedirectUrl(`${issuer}/authorize`, query), 302);
		}
	);

	app.post<{ Body: Record<string, string> | undefined }>('/token', async (request, reply) => {
		const body = request.body ?? {};
		const grant = codes.get(body['code'] ?? '');
		codes.delete(body['code'] ?? '');
		const verifier = body['code_verifier'] ?? '';
		const isGranted =
			grant !== undefined &&
			body['grant_type'] === 'authorization_code' &&
			body['client_id'] === consoleClientId &&
			body['redirect_uri'] === grant.redirectUri &&
			grant.expiresAtMs > Date.now() &&
			createHash('sha256').update(verifier).digest('base64url') === grant.codeChallenge;
		if (!isGranted) {
			return reply.code(400).header('cache-control', 'no-store').send({ error: 'invalid_grant' });
		}
		const { session } = grant;
		const idToken = await new SignJWT({
			sid: session.id,
			email: session.person.email,
			name: session.person.name
		})
			.setProtectedHeader({ alg: 'RS256', kid: KEY_ID })
			.setIssuer(issuer)
			.setSubject(getSubject(session.person))
			.setAudience(consoleClientId)
			.setIssuedAt()
			.setExpirationTime('1h')
			.sign(signingKeys.privateKey);
		return reply.header('cache-control', 'no-store').send({
			access_token: issueAccessToken(session, {}),
			token_type: 'Bearer',
			expires_in: ACCESS_TOKEN_LIFETIME_SECONDS,
			scope: 'openid email profile',
			id_token: idToken
		});
	});

	// The console's sign-out: the session ends here and at the console, then the browser goes where
	// the console asked, if it registered it.
	app.get<{ Querystring: Record<string, string> }>('/logout', async (request, reply) => {
		const hinted = request.query['id_token_hint'];
		const hintedSession =
			hinted === undefined ? undefined : sessions.get(String(decodeJwt(hinted)['sid']));
		const session = readSessionCookie(request.headers.cookie) ?? hintedSession ?? null;
		if (session !== null) await endSession(session.id);
		void reply.header('set-cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Max-Age=0`);
		const back = request.query['post_logout_redirect_uri'];
		if (consoleUris !== null && back === consoleUris.homeUri) {
			return reply.redirect(makeRedirectUrl(back, { state: request.query['state'] }), 302);
		}
		return reply.type('text/html; charset=utf-8').send('<p>You are signed out of Twake.</p>');
	});

	// What a process that starts the fake drives it with, for a browser's journeys, which run at once
	// with the same people: a session is named by the id the browser holds in its cookie.
	app.post<{ Body: { sessionId?: string } | undefined }>(
		'/control/end-session',
		async (request, reply) => {
			const status = await endSession(request.body?.sessionId ?? '');
			return reply.send({ status });
		}
	);
	// The console learns of a session's end while the session lasts at the SSO, as when the SSO's
	// back-channel logout is the only one of its two calls that works.
	app.post<{ Body: { sessionId?: string } | undefined }>(
		'/control/back-channel-logout',
		async (request, reply) => {
			const status = await sendBackChannelLogout(request.body?.sessionId ?? '');
			return reply.send({ status });
		}
	);

	await app.listen({ host: options.listenHost ?? LISTEN_HOST_FOR_CONTAINERS, port: 0 });
	const address = app.server.address();
	if (address === null || typeof address === 'string') throw new Error('The fake has no port');
	issuer = `http://${hostname}:${address.port}`;

	return {
		issuer,
		consoleClientId,
		platformClientId,
		platformClientSecret,
		get introspections() {
			return introspections;
		},
		registerConsole: (publicUrl) => {
			consoleUris = {
				redirectUri: `${publicUrl}/console/callback`,
				homeUri: `${publicUrl}/console/`,
				logoutUri: `${publicUrl}/console/api/backchannel-logout`
			};
		},
		addPerson: (person) => {
			persons.set(person.email, person);
		},
		signIn: (person, signInOptions = {}) => {
			const existing =
				signInOptions.sessionId === undefined ? undefined : sessions.get(signInOptions.sessionId);
			const session = existing ?? startSession(person);
			return { accessToken: issueAccessToken(session, signInOptions), sessionId: session.id };
		},
		revokeToken: (accessToken) => {
			const issued = tokens.get(accessToken);
			if (issued !== undefined) issued.active = false;
		},
		sendBackChannelLogout,
		endSession,
		endSessions: endSessionsOf,
		makeLogoutToken: (logoutOptions = {}) => signLogoutToken(logoutOptions),
		setAvailable: (value) => {
			available = value;
		},
		close: async () => {
			await app.close();
		}
	};
}
