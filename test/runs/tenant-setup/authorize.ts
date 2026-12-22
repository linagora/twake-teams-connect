import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { makeUrlUnder } from '../../../src/infra/url.js';
import { makeCodeChallenge } from '../../../src/product/port.js';
import type { BrowserReturn } from '../../harness/sign-in-callback.js';
import { defineCommand, type Command, type RunContext } from './command.js';
import { readIdentity } from './identity.js';
import { describeCall } from './microsoft.js';
import { makeRecord } from './results.js';
import {
	isAlone,
	listBeyondBasics,
	normalizeScope,
	readGrantedScopes,
	resolveScopes,
	scopeName,
	scopeSelection
} from './scopes.js';
import { isGuid, maskAddresses, readErrorNumbers, readRequestIds } from './scrub.js';
import { makeSession } from './sessions.js';
import { APP_NAMES, type AppName } from './settings.js';
import { requireApp, sessionName } from './steps.js';

// Where each app's registration sends the browser back, as scripts/setup-linagora-app.ps1 lists
// them for the `contract` environment: the onboarding app's session callback, and the bridges'
// sign-in callback, which is also where an admin consent for the bridges' app can return.
const REDIRECT_PATHS: Readonly<Record<AppName, string>> = {
	onboarding: '/connect/signin/callback',
	bridge: '/signin/callback'
};

// What a sign-in asks for besides its permissions to be given the account's id: the ID token comes
// to an app that asked for `openid`, and carries `oid` only if it asked for `profile` too (Microsoft
// identity platform ID token claims reference, updated 2026-12-05, read 2026-12-22).
const IDENTIFY_SCOPES = ['openid', 'profile'] as const;

const tenant = z.union([z.literal('organizations'), z.guid()]).default('organizations');
const redirectPath = z
	.string()
	.regex(/^\/[A-Za-z0-9/_.-]*$/, 'Not a path')
	.optional();
// The label of the account the maintainer signs in with, a role and never a person: the page's
// instruction, and what the results keep of it, since the roles are what several questions compare.
const account = z.string().min(1).max(200).default('the account the page offers');
const timeoutSeconds = z.number().int().min(1).max(3_600).default(300);

const tokenAnswerSchema = z
	.object({
		access_token: z.string().min(1),
		scope: z.string().optional(),
		expires_in: z.coerce.number().int().min(1).default(3_600),
		refresh_token: z.string().optional(),
		id_token: z.string().optional()
	})
	.transform((answer) => ({
		accessToken: answer.access_token,
		grantedScopes: readGrantedScopes(answer.scope),
		expiresInSeconds: answer.expires_in,
		refreshTokenIssued: answer.refresh_token !== undefined,
		identity: readIdentity(answer.id_token)
	}));

export const authorizeCommands: readonly Command[] = [
	defineCommand({
		name: 'signin',
		help:
			"Signs a person in at an app, in the maintainer's browser, and keeps the session in memory. " +
			'Arguments: session, app (onboarding or bridge), tenant, scopes (default, setup, bridge or names), ' +
			'plus (more names, asked at the same sign-in), prompt, loginHint (an address, sent as login_hint), ' +
			"identify (asks for openid and profile, to record the account's id), alone (the one permission the " +
			'sign-in is about: the result says whether it is the only one the token carries beyond the basics), ' +
			'as, redirectPath, timeoutSeconds.',
		args: z.strictObject({
			session: sessionName,
			app: z.enum(APP_NAMES),
			tenant,
			scopes: scopeSelection,
			plus: z.array(scopeName).max(10).default([]),
			prompt: z.enum(['none', 'login', 'consent', 'select_account']).optional(),
			loginHint: z.email().optional(),
			identify: z.boolean().default(false),
			alone: scopeName.optional(),
			as: account,
			redirectPath,
			timeoutSeconds
		}),
		run: async (context, args) => {
			const app = requireApp(context, args.app);
			const scopes = [
				...resolveScopes(args.scopes),
				...args.plus,
				...(args.identify ? IDENTIFY_SCOPES : [])
			];
			const path = args.redirectPath ?? REDIRECT_PATHS[args.app];
			const redirectUri = makeRedirectUri(context, path);
			const state = randomBytes(16).toString('base64url');
			const codeVerifier = randomBytes(32).toString('base64url');
			const url = makeUrlUnder(
				context.settings.authorityUrl,
				`${args.tenant}/oauth2/v2.0/authorize`
			);
			// The parameters and their order are the bridge's own sign-in URL's (makeAuthorizeUrlAt in
			// src/product/port.ts), so that a sign-in of the run tries the URL a user gets.
			url.search = new URLSearchParams({
				client_id: app.client.clientId,
				response_type: 'code',
				redirect_uri: redirectUri,
				response_mode: 'query',
				scope: scopes.join(' '),
				state,
				code_challenge: makeCodeChallenge(codeVerifier),
				code_challenge_method: 'S256',
				...(args.loginHint === undefined ? {} : { login_hint: args.loginHint }),
				...(args.prompt === undefined ? {} : { prompt: args.prompt })
			}).toString();
			const instruction =
				args.prompt === 'none'
					? `Open this address in the browser where ${args.as} is signed in: no page should show.`
					: `Open this address in a browser and sign in as ${args.as}, within ${args.timeoutSeconds} seconds.`;
			const back = await askAndWait(context, 'signin', url, instruction, {
				state,
				path,
				timeoutSeconds: args.timeoutSeconds
			});
			const base = {
				session: args.session,
				// The address of a login hint is in the page's address the maintainer opens, and nowhere else.
				facts: {
					app: args.app,
					tenant: args.tenant,
					prompt: args.prompt ?? null,
					redirectPath: path,
					requestedScopes: [...scopes],
					signedInAs: maskAddresses(args.as),
					loginHintSent: args.loginHint !== undefined
				}
			};
			if (back.kind !== 'returned') {
				context.results.record(makeRecord('signin', { ...base, ok: false, failure: back.kind }));
				return;
			}
			const code = back.params.get('code');
			if (code === null) {
				context.results.record(
					makeRecord('signin', { ...base, ok: false, ...readRefusal(back.params) })
				);
				return;
			}
			const call = await context.calls.redeem(
				app,
				args.tenant,
				scopes,
				{
					grant_type: 'authorization_code',
					code,
					redirect_uri: redirectUri,
					code_verifier: codeVerifier
				},
				tokenAnswerSchema
			);
			if (!call.result.ok) {
				context.results.record(makeRecord('signin', { ...base, ...describeCall(call) }));
				return;
			}
			const token = call.result.value;
			const session = makeSession({
				name: args.session,
				app: args.app,
				tenantId: isGuid(args.tenant)
					? args.tenant.toLowerCase()
					: (token.identity?.tenantId ?? null),
				accessToken: token.accessToken,
				grantedScopes: token.grantedScopes,
				userId: token.identity?.userId ?? null,
				expiresInSeconds: token.expiresInSeconds
			});
			context.sessions.set(session);
			context.results.record(
				makeRecord('signin', {
					...base,
					...describeCall(call),
					tenantId: session.tenantId,
					ids: {
						appId: app.client.clientId,
						...(session.userId === null ? {} : { userId: session.userId })
					},
					facts: {
						...base.facts,
						grantedScopes: token.grantedScopes,
						identified: session.userId !== null,
						...(args.alone === undefined ? {} : describeIsolation(token.grantedScopes, args.alone)),
						expiresInSeconds: token.expiresInSeconds,
						refreshTokenIssued: token.refreshTokenIssued
					}
				})
			);
		}
	}),
	defineCommand({
		name: 'consent',
		help:
			'Sends the maintainer to the admin consent page of an app and records where it sends the browser back. ' +
			'Arguments: app, tenant, scopes, as, redirectPath, timeoutSeconds.',
		args: z.strictObject({
			app: z.enum(APP_NAMES),
			tenant,
			scopes: scopeSelection,
			as: account,
			redirectPath,
			timeoutSeconds
		}),
		run: async (context, args) => {
			const app = requireApp(context, args.app);
			const scopes = resolveScopes(args.scopes);
			const path = args.redirectPath ?? REDIRECT_PATHS[args.app];
			const state = randomBytes(16).toString('base64url');
			const url = makeUrlUnder(context.settings.authorityUrl, `${args.tenant}/v2.0/adminconsent`);
			url.search = new URLSearchParams({
				client_id: app.client.clientId,
				scope: scopes.join(' '),
				redirect_uri: makeRedirectUri(context, path),
				state
			}).toString();
			const back = await askAndWait(
				context,
				'consent',
				url,
				`Open this address in a browser and give the admin consent as ${args.as}, within ${args.timeoutSeconds} seconds.`,
				{ state, path, timeoutSeconds: args.timeoutSeconds }
			);
			const facts = {
				app: args.app,
				tenant: args.tenant,
				redirectPath: path,
				requestedScopes: [...scopes],
				signedInAs: maskAddresses(args.as)
			};
			if (back.kind !== 'returned') {
				context.results.record(makeRecord('consent', { facts, ok: false, failure: back.kind }));
				return;
			}
			// The endpoint's error answer carries `admin_consent=True` as well as the error, so the
			// flag alone proves nothing: a consent is given where it says True and no error came
			// (Microsoft identity platform admin consent protocols, updated 2026-12-05, read 2026-12-22).
			// The `tenant` it names is recorded and decides nothing: the page says never to use it to
			// authenticate or authorize.
			const adminConsent = readAdminConsent(back.params.get('admin_consent'));
			const refusal = readRefusal(back.params);
			const consentedTenant = back.params.get('tenant');
			context.results.record(
				makeRecord('consent', {
					...refusal,
					ok: adminConsent === 'True' && !back.params.has('error'),
					tenantId: isGuid(consentedTenant) ? consentedTenant.toLowerCase() : null,
					facts: { ...facts, adminConsent }
				})
			);
		}
	}),
	defineCommand({
		name: 'sessions',
		help: 'Lists the sessions kept in memory: name, app, tenant, the permissions of the token and the time left. Never a token.',
		args: z.strictObject({}),
		run: async ({ results, sessions }) => {
			results.say({
				type: 'sessions',
				sessions: sessions.list().map((session) => ({
					name: session.name,
					app: session.app,
					tenantId: session.tenantId,
					grantedScopes: session.grantedScopes,
					secondsLeft: Math.max(0, Math.round((session.expiresAtMs - Date.now()) / 1_000))
				}))
			});
		}
	}),
	defineCommand({
		name: 'forget',
		help: 'Drops a session from memory. Arguments: session.',
		args: z.strictObject({ session: sessionName }),
		run: async ({ results, sessions }, { session }) => {
			results.say({ type: 'forgotten', session, found: sessions.forget(session) });
		}
	})
];

// Entra ignores "the port component" of a localhost redirect URI when it matches one, so the run
// takes the port it has free (Redirect URI best practices, updated 2026-12-18, read 2026-12-22).
function makeRedirectUri(context: RunContext, path: string): string {
	return `http://localhost:${context.callbacks.port}${path}`;
}

// The page is the maintainer's to open, and the run waits for the browser to come back from it.
async function askAndWait(
	context: RunContext,
	command: string,
	url: URL,
	instruction: string,
	expectation: { readonly state: string; readonly path: string; readonly timeoutSeconds: number }
): Promise<BrowserReturn> {
	context.askToOpen({ command, url: url.toString(), instruction });
	return context.callbacks.waitForReturn({
		state: expectation.state,
		path: expectation.path,
		timeoutMs: expectation.timeoutSeconds * 1_000
	});
}

// What a sign-in's token carries beyond the basics, and whether the permission a question is about
// is the only one: Entra may put into a token the permissions an earlier consent gave as well as the
// ones asked, so that a call that works with it may owe nothing to the permission under test. That
// is a hypothesis, since no page read for the run says either way, and the record tests it.
function describeIsolation(
	granted: readonly string[] | null,
	permission: string
): Readonly<Record<string, string | boolean | readonly string[] | null>> {
	return {
		alone: normalizeScope(permission),
		beyondBasics: granted === null ? null : listBeyondBasics(granted),
		isolated: granted === null ? null : isAlone(granted, permission)
	};
}

// What `admin_consent` says, if it is one of the two values the page documents.
function readAdminConsent(value: string | null): 'True' | 'False' | 'other' | null {
	if (value === null) return null;
	const lowered = value.toLowerCase();
	if (lowered === 'true') return 'True';
	return lowered === 'false' ? 'False' : 'other';
}

interface Refusal {
	readonly errorCode: string | null;
	readonly errorCodes: readonly number[];
	readonly requestId: string | null;
	readonly ids: Readonly<Record<string, string>>;
}

// What a page that sent the browser back says of why. The `error` is kept if it is an OAuth error
// code (invalid_request, access_denied, consent_required), a word of lowercase letters and
// underscores, and any other text is withheld. The `error_description` is never kept: it quotes
// accounts, tenants and apps. Only the AADSTS numbers and the trace and correlation ids in it are.
function readRefusal(params: URLSearchParams): Refusal {
	const error = params.get('error');
	const description = params.get('error_description') ?? '';
	const { traceId, correlationId } = readRequestIds(description);
	return {
		errorCode: error === null ? null : /^[a-z_]{1,60}$/.test(error) ? error : '<withheld>',
		errorCodes: readErrorNumbers(description),
		requestId: traceId,
		ids: correlationId === null ? {} : { correlationId }
	};
}
