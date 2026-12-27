import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import { reportError } from '../../infra/errors.js';
import { readLanguage, sendRenderedPage } from '../../infra/pages.js';
import type { ConnectionFailure } from '../schema.js';
import { listPeopleOfTenant } from './changes.js';
import {
	openConnection,
	receiveConsent,
	receiveSignIn,
	startConsent,
	startSetup,
	type ConnectionDeps,
	type Ticks
} from './flow.js';
import {
	makeLegCookieClearing,
	makeLegCookieHeader,
	readLegKey,
	SETUP_PAGE_LIFETIME_MS,
	type LegCookie
} from './legs.js';
import {
	renderConnectedPage,
	renderConnectPage,
	renderDeclinedPage,
	renderFailurePage,
	renderRedirectPage,
	renderSetupElsewherePage,
	renderSetupPage,
	renderUpdatePage
} from './pages.js';
import { OPTIONAL_CONSENTS } from './optional-consents.js';
import { computeExpectedPeople } from './people.js';
import { readSetupPage } from './setup-run.js';
import { makeGuestsDigest } from './update.js';

// The params of a route are strings, as Fastify reads them from the path.
type Params = Record<string, string>;

type Handler<P extends Params> = (
	request: FastifyRequest<{ Params: P }>,
	reply: FastifyReply
) => Promise<FastifyReply>;

// What a tenant admin reaches on the public listener, with no Twake account: the page a connection
// URL opens, which sends them to the onboarding app's consent page, or to Microsoft's admin consent
// for the LINAGORA app, and the callbacks Microsoft sends them back to, which end on the page that
// says what is left to do in their tenant.
export function registerConnectionRoutes(app: FastifyInstance, deps: ConnectionDeps): void {
	// A failure is reported, and its page says so rather than Fastify's, which would show the
	// error's message.
	const guarded =
		<P extends Params>(handler: Handler<P>): Handler<P> =>
		async (request, reply) => {
			try {
				return await handler(request, reply);
			} catch (error: unknown) {
				reportError(deps.logger, error, { requestId: request.id }, 'connection request failed');
				return sendFailurePage(reply, request, 'not connected');
			}
		};

	app.get<{ Params: { token: string } }>(
		'/connect/:token',
		guarded(async (request, reply) => {
			const { token } = request.params;
			const opened = await openConnection(deps, token);
			if (opened.kind === 'failed') {
				return sendFailurePage(reply, request, opened.failure, opened.isUpdate);
			}
			if (opened.update !== null) {
				// A platform that sets no tenant up has nothing to update, and no way by hand.
				if (deps.setup === null) {
					return sendFailurePage(reply, request, 'no tenant setup', true);
				}
				return sendRenderedPage(
					reply,
					renderUpdatePage(readLanguage(request), {
						organization: opened.bridge.serverName,
						role: opened.connection.role,
						expiresAt: opened.connection.expiresAt,
						addresses: opened.update.people.map(({ email }) => email),
						departures: [...new Set(opened.update.departures.map(({ address }) => address))].sort(),
						guests: [...new Set(opened.update.guests.map(({ address }) => address))].sort(),
						guestsDigest:
							opened.update.guests.length === 0 ? null : makeGuestsDigest(opened.update.guests),
						isListChanged: readQuery(request).has('listChanged'),
						consentsOffered: opened.update.consentsOffered,
						consentsGiven: opened.update.consentsGiven,
						scopes: opened.update.scopes,
						continuePath: `/connect/${token}/setup`
					})
				);
			}
			const consentPath = `/connect/${token}/consent`;
			return sendRenderedPage(
				reply,
				renderConnectPage(readLanguage(request), {
					organization: opened.bridge.serverName,
					role: opened.connection.role,
					expiresAt: opened.connection.expiresAt,
					addresses: computeExpectedPeople(opened.bridge.allowlist, opened.connection.people).map(
						({ email }) => email
					),
					setup:
						deps.setup === null
							? null
							: { continuePath: `/connect/${token}/setup`, byHandPath: consentPath },
					continuePath: consentPath
				})
			);
		})
	);

	// The cookie that ties a leg to the browser it goes to is set on the answer that sends the browser
	// there, and taken off the answer that takes the leg back, whatever that answer is.
	const setLegCookie = (reply: FastifyReply, leg: LegCookie, lifetimeMs?: number): void => {
		reply.header('set-cookie', makeLegCookieHeader(leg, deps.config.publicUrl, lifetimeMs));
	};
	const clearLegCookie = (reply: FastifyReply, query: URLSearchParams): void => {
		reply.header(
			'set-cookie',
			makeLegCookieClearing(query.get('state') ?? '', deps.config.publicUrl)
		);
	};

	app.get<{ Params: { token: string } }>(
		'/connect/:token/setup',
		guarded(async (request, reply) => {
			const query = readQuery(request);
			// A box is ticked by the person on the page, who read what it costs, and by no address that
			// another sent them: the organization's admin holds the URL, and could read the digest of the page
			// and send the tenant admin the address with a box ticked already. The page again, with no
			// sentence, since nothing changed in its lists, and no sign-in. One rule over every box.
			if (hasTick(query) && !isFromOwnPage(request)) {
				return sendSeeOther(reply, `/connect/${request.params.token}`);
			}
			const started = await startSetup(deps, request.params.token, readTicks(query));
			if (started.kind === 'failed') {
				return sendFailurePage(reply, request, started.failure, started.isUpdate);
			}
			// The accounts that the tick named are not those that the platform finds now: the page again,
			// with the list as it stands, and no sign-in.
			if (started.kind === 'list changed') {
				return sendSeeOther(reply, `/connect/${request.params.token}?listChanged`);
			}
			setLegCookie(reply, started.leg);
			// A form's answer is a page that redirects: a browser stops a form answered by a redirect to
			// another origin, and one that goes on through a third (docs/decisions.md, 2026-12-25). A link's
			// answer is the redirect itself.
			return query.has('form')
				? sendRenderedPage(reply, renderRedirectPage(readLanguage(request), started.url))
				: sendRedirect(reply, started.url);
		})
	);

	app.get<{ Params: { token: string } }>(
		'/connect/:token/consent',
		guarded(async (request, reply) => {
			const started = await startConsent(deps, request.params.token);
			if (started.kind === 'failed') {
				return sendFailurePage(reply, request, started.failure, started.isUpdate);
			}
			setLegCookie(reply, started.leg);
			return sendRedirect(reply, started.url);
		})
	);

	app.get(
		'/connect/consent/callback',
		guarded(async (request, reply) => {
			const query = readQuery(request);
			const answered = await receiveConsent(
				deps,
				query,
				readLegKey(request.headers.cookie, query.get('state') ?? '')
			);
			clearLegCookie(reply, query);
			if (answered.kind === 'failed') {
				return sendFailurePage(reply, request, answered.failure, answered.isUpdate);
			}
			setLegCookie(reply, answered.leg);
			return sendRedirect(reply, answered.url);
		})
	);

	app.get(
		'/connect/signin/callback',
		guarded(async (request, reply) => {
			const query = readQuery(request);
			const connected = await receiveSignIn(
				deps,
				query,
				readLegKey(request.headers.cookie, query.get('state') ?? '')
			);
			if (connected.kind === 'setup') {
				// The leg's cookie stays, for as long as the page that follows the setup may be read.
				setLegCookie(reply, connected.leg, SETUP_PAGE_LIFETIME_MS);
				return sendSeeOther(reply, `/connect/setups/${connected.pageToken}`);
			}
			clearLegCookie(reply, query);
			if (connected.kind === 'failed') {
				return sendFailurePage(reply, request, connected.failure, connected.isUpdate);
			}
			if (connected.kind === 'declined') {
				setLegCookie(reply, connected.leg);
				return sendRenderedPage(
					reply,
					renderDeclinedPage(readLanguage(request), connected.consentUrl)
				);
			}
			return sendRenderedPage(
				reply,
				renderConnectedPage(readLanguage(request), {
					organization: connected.bridge.serverName,
					role: connected.connection.role,
					tenantName: connected.tenant.name,
					progress: connected.progress,
					// Those whom the URL gave access to, as no entry names a tenant before it connects.
					addresses: listPeopleOfTenant(connected.bridge, connected.tenant.id).map(
						({ email }) => email
					),
					appId: deps.config.microsoft.client.clientId
				})
			);
		})
	);

	// The page that follows a session, which only the browser that started the session reads: it
	// follows the steps as they run, and shows what was done once they ended.
	app.get<{ Params: { token: string } }>(
		'/connect/setups/:token',
		guarded(async (request, reply) => {
			const read = await readSetupPage(deps, request.params.token, request.headers.cookie);
			const language = readLanguage(request);
			if (read.kind === 'elsewhere') {
				return sendRenderedPage(reply, renderSetupElsewherePage(language));
			}
			return sendRenderedPage(reply, renderSetupPage(language, read.view));
		})
	);
}

function readQuery(request: FastifyRequest): URLSearchParams {
	return new URL(request.url, 'http://platform').searchParams;
}

// The boxes of the pages' form, by the name of their field: the deletion of the guest accounts of the people
// who left, and one for each optional permission. A box added to the pages is added here, which is the one
// place that the rule on where a tick may come from reads.
const BOX_NAMES: readonly string[] = ['deleteGuests', ...OPTIONAL_CONSENTS];

// Whether the request ticks a box, whatever its value.
function hasTick(query: URLSearchParams): boolean {
	return BOX_NAMES.some((name) => query.has(name));
}

// What the request ticks, as words and a digest: nothing in it is believed (`startSetup` compares the digest
// with the list it finds, and keeps the permissions it offers), and a field that is no box is none of its
// business, a scope name that a browser sends least of all.
function readTicks(query: URLSearchParams): Ticks {
	return {
		deleteGuests: query.get('deleteGuests'),
		consents: OPTIONAL_CONSENTS.filter((word) => query.has(word))
	};
}

// Whether the browser says that a request comes from the platform's own page, as the form of the update page
// does: `same-origin`. A link from another site says `cross-site`, and an address that a person opens from
// outside the page, typed, pasted or sent to them, says `none`. A browser from before 2023 sends no such
// header, and is not covered (docs/decisions.md, 2026-12-25).
function isFromOwnPage(request: FastifyRequest): boolean {
	const site = request.headers['sec-fetch-site'];
	return site === undefined || site === 'same-origin';
}

async function sendFailurePage(
	reply: FastifyReply,
	request: FastifyRequest,
	failure: ConnectionFailure,
	isUpdate = false
): Promise<FastifyReply> {
	return sendRenderedPage(reply, renderFailurePage(readLanguage(request), failure, isUpdate));
}

// To the page that follows a setup, once the browser has made its request: a refresh of that page
// does not make the request again.
function sendSeeOther(reply: FastifyReply, path: string): FastifyReply {
	return reply
		.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
		.redirect(path, 303);
}

// To Microsoft's page: no cache keeps the URL, which holds a state, and nothing sends it on.
function sendRedirect(reply: FastifyReply, url: string): FastifyReply {
	return reply
		.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
		.redirect(url, 302);
}
