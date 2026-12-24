import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';

import { escapeHtml } from '../../infra/html.js';
import { CLIENT_ASSERTION_TYPE } from '../client-assertion.js';
import { makeInputHtml, readQuery, sendHtml } from './html.js';
import type { ClientAuthentication, SimulatedMicrosoft, TokenError } from './microsoft.js';
import { registerTenantSetupRoutes } from './tenant-setup.js';

// What a platform that connects tenants asks of Microsoft over HTTP, as Microsoft documents it: the
// tenant admin's consent, the token endpoint, and Graph's organization. The simulator's sign-in
// page is the one the bridge's links use. These pages and answers are the simulator's reading of
// the documentation, each cited with the page's date and the day it was read.

const newTenant = z.object({
	id: z.guid().transform((id) => id.toLowerCase()),
	name: z.string().min(1),
	verifiedDomains: z.array(z.string().min(1)).default([])
});
const newRedirectUri = z.object({ uri: z.url() });
const decision = z.enum(['accept', 'decline']);

// How long a token endpoint's answer says its access token lasts: "expires_in", 3599 in Microsoft's
// example (Microsoft identity platform and OAuth 2.0 authorization code flow, updated 2026-12-05,
// read 2026-12-20).
const ACCESS_TOKEN_SECONDS = 3_599;

// The token endpoint's error codes the simulator answers with, which the page calls "STS-specific
// error codes that can help in diagnostics" (Microsoft identity platform and OAuth 2.0 authorization
// code flow, updated 2026-12-05, read 2026-12-20); the numbers are the simulator's. Each error has
// its HTTP status: a client that fails to authenticate gets 401 (The OAuth 2.0 Authorization
// Framework, RFC 6749, section 5.2).
const TOKEN_ERRORS: Readonly<
	Record<TokenError, { readonly status: number; readonly code: number; readonly text: string }>
> = {
	invalid_client: {
		status: 401,
		code: 7000215,
		text: 'Invalid client secret provided, or the assertion was not signed by a certificate of the app.'
	},
	invalid_grant: {
		status: 400,
		code: 70000,
		text: 'The authorization code or the PKCE code verifier is not valid, or it expired.'
	},
	consent_required: {
		status: 400,
		code: 65001,
		text: 'The app asked for a scope without consent.'
	},
	temporarily_unavailable: { status: 503, code: 90033, text: 'Microsoft is too busy.' }
};

export function registerTenantConnectionRoutes(
	app: FastifyInstance,
	microsoft: SimulatedMicrosoft
): void {
	// The token endpoint takes the form the documentation shows: application/x-www-form-urlencoded.
	app.addContentTypeParser(
		'application/x-www-form-urlencoded',
		{ parseAs: 'string' },
		(_request, body, done) => {
			done(null, new URLSearchParams(body.toString()));
		}
	);

	// The page that asks a tenant administrator to approve the permissions the app requests. The
	// simulator's form asks which account signs in, and gives two answers, as the page's buttons do.
	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/v2.0/adminconsent',
		async (request, reply) => {
			const query = readQuery(request.url);
			const problem = microsoft.findConsentProblem(request.params.tenantId, query);
			if (problem !== null) return sendHtml(reply, 400, `<p>${escapeHtml(problem)}</p>`);
			const hidden = [...query].map(([name, value]) => makeInputHtml('hidden', name, value));
			return sendHtml(
				reply,
				200,
				[
					'<h1>Permissions requested</h1>',
					`<p>${escapeHtml(query.get('scope') ?? '')}</p>`,
					'<form method="get" action="adminconsent/decision">',
					makeInputHtml('email', 'login', ''),
					...hidden,
					'<button type="submit" name="decision" value="accept">Accept</button>',
					'<button type="submit" name="decision" value="decline">Cancel</button>',
					'</form>'
				].join('\n')
			);
		}
	);

	app.get<{ Params: { tenantId: string } }>(
		'/:tenantId/v2.0/adminconsent/decision',
		async (request, reply) => {
			const query = readQuery(request.url);
			const answered = decision.safeParse(query.get('decision'));
			if (!answered.success) return sendHtml(reply, 400, '<p>no decision</p>');
			const outcome = microsoft.consent(
				request.params.tenantId,
				query,
				query.get('login') ?? '',
				answered.data
			);
			if (!outcome.ok) return sendHtml(reply, 400, `<p>${escapeHtml(outcome.problem)}</p>`);
			return reply.redirect(outcome.redirectTo, 302);
		}
	);

	// The authorization code grant's token request, which a confidential client signs with its secret
	// or with an assertion. The answer carries a refresh token only when `offline_access` was asked:
	// "Only provided if `offline_access` scope was requested" (Microsoft identity platform and OAuth
	// 2.0 authorization code flow, updated 2026-12-05, read 2026-12-20).
	app.post<{ Params: { tenantId: string }; Body: unknown }>(
		'/:tenantId/oauth2/v2.0/token',
		async (request, reply) => {
			const form = request.body;
			if (!(form instanceof URLSearchParams)) {
				return sendTokenError(reply, 400, 9002313, 'invalid_request', 'The request is not a form.');
			}
			if (form.get('grant_type') !== 'authorization_code') {
				return sendTokenError(
					reply,
					400,
					70003,
					'unsupported_grant_type',
					'The app asked for a grant type the simulator does not play.'
				);
			}
			const authentication = readClientAuthentication(form);
			if (authentication === null) {
				return sendTokenError(
					reply,
					401,
					7000218,
					'invalid_client',
					'The request carries neither a client secret nor a client assertion.'
				);
			}
			const redeemed = microsoft.redeemCode({
				...authentication,
				code: form.get('code') ?? '',
				codeVerifier: form.get('code_verifier') ?? '',
				redirectUri: form.get('redirect_uri') ?? ''
			});
			if (!redeemed.ok) {
				const { status, code, text } = TOKEN_ERRORS[redeemed.error];
				return sendTokenError(reply, status, code, redeemed.error, text);
			}
			return reply.send({
				token_type: 'Bearer',
				scope: redeemed.scopes.join(' '),
				expires_in: ACCESS_TOKEN_SECONDS,
				ext_expires_in: ACCESS_TOKEN_SECONDS,
				access_token: redeemed.accessToken,
				...(redeemed.scopes.includes('offline_access')
					? { refresh_token: redeemed.refreshToken }
					: {})
			});
		}
	);

	// Graph's list of organizations, whose one object an account that signed in with User.Read reads
	// the id, the display name and the verified domains of, the other properties being null (List
	// organizations, updated 2026-05-14, read 2026-12-20). $select keeps the properties it names.
	app.get('/v1.0/organization', async (request, reply) => {
		const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
		const organization = token === undefined ? null : microsoft.findOrganization(token);
		if (organization === null) {
			return reply.code(401).send({
				error: {
					code: 'InvalidAuthenticationToken',
					message: 'Access token validation failure.',
					innerError: { 'request-id': randomUUID(), date: new Date().toISOString() }
				}
			});
		}
		const selected = readQuery(request.url).get('$select');
		const properties: Readonly<Record<string, unknown>> = {
			id: organization.id,
			deletedDateTime: null,
			businessPhones: [],
			city: null,
			country: null,
			countryLetterCode: null,
			createdDateTime: null,
			defaultUsageLocation: null,
			displayName: organization.displayName,
			marketingNotificationEmails: [],
			partnerTenantType: null,
			postalCode: null,
			preferredLanguage: null,
			state: null,
			street: null,
			technicalNotificationMails: [],
			tenantType: null,
			assignedPlans: [],
			provisionedPlans: [],
			verifiedDomains: organization.verifiedDomains
		};
		const names = selected === null ? null : new Set(['id', ...selected.split(',')]);
		return {
			'@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#organization',
			value: [
				Object.fromEntries(
					Object.entries(properties).filter(([name]) => names === null || names.has(name))
				)
			]
		};
	});

	// Microsoft plays one more tenant, as one more tenant admin's organization does, and the app
	// registration lists one more redirect URI, as its platform's script adds.
	app.post('/_control/tenants', async (request, reply) => {
		const parsed = newTenant.safeParse(request.body);
		if (!parsed.success) {
			return reply.code(400).send({ error: 'Expected an id, a name and verified domains' });
		}
		if (!microsoft.addTenant(parsed.data)) return reply.code(409).send({ error: 'Known tenant' });
		return reply.code(201).send({ id: parsed.data.id });
	});

	app.post('/_control/redirect-uris', async (request, reply) => {
		const parsed = newRedirectUri.safeParse(request.body);
		if (!parsed.success) return reply.code(400).send({ error: 'Expected a URI' });
		microsoft.registerRedirectUri(parsed.data.uri);
		return reply.code(204).send();
	});

	app.get<{ Params: { tenantId: string } }>(
		'/_control/tenants/:tenantId/consent',
		async (request) => ({
			consented: microsoft.hasConsented(request.params.tenantId)
		})
	);

	registerTenantSetupRoutes(app, microsoft);
}

// A token request's client, by the secret it sends or by the assertion it signs: "The parameters
// are same as the request by shared secret except that the `client_secret` parameter is replaced by
// two parameters: a `client_assertion_type` and `client_assertion`" (Microsoft identity platform and
// OAuth 2.0 authorization code flow, updated 2026-12-05, read 2026-12-20).
function readClientAuthentication(form: URLSearchParams): ClientAuthentication | null {
	const clientId = form.get('client_id') ?? '';
	const clientSecret = form.get('client_secret');
	if (clientSecret !== null) return { clientId, clientSecret };
	const clientAssertion = form.get('client_assertion');
	if (clientAssertion !== null && form.get('client_assertion_type') === CLIENT_ASSERTION_TYPE) {
		return { clientId, clientAssertion };
	}
	return null;
}

// An error as the token endpoint's page shows it: the error, a description that starts with its
// AADSTS code, the code, and the ids that help diagnostics.
function sendTokenError(
	reply: FastifyReply,
	status: number,
	code: number,
	error: string,
	description: string
): FastifyReply {
	const timestamp = new Date().toISOString();
	return reply.code(status).send({
		error,
		error_description: `AADSTS${code}: ${description}`,
		error_codes: [code],
		timestamp,
		trace_id: randomUUID(),
		correlation_id: randomUUID()
	});
}
