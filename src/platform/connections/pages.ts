import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';

import { CATALOGUES } from '../../i18n/catalogue.js';
import { FORMATS } from '../../i18n/formats.js';
import type { Language } from '../../i18n/languages.js';
import { escapeHtml } from '../../infra/html.js';
import { makeLanguageHeaders } from '../../infra/pages.js';
import { SIGN_IN_SCOPES } from '../../product/port.js';
import type { ConnectionFailure, ConnectionRole } from '../schema.js';
import type { SetupOutcome } from './flow.js';
import { GRANT_SCOPE, SESSION_SCOPES } from './setup-microsoft.js';
import type { BridgeProgress } from './tenants.js';

// The pages a connection URL opens, and the callbacks of Microsoft end on, which the platform
// renders: a tenant admin has no Twake account and runs no application. Each is in the language
// the browser prefers among the seven.

const FAILURE_STATUS: Readonly<Record<ConnectionFailure, number>> = {
	unknown: 404,
	used: 410,
	expired: 410,
	revoked: 410,
	'step expired': 400,
	'other browser': 403,
	'bridge unavailable': 503,
	'home tenant exists': 409,
	'consent refused': 400,
	'sign-in refused': 400,
	'other tenant': 403,
	'unusable organization': 502,
	'already connected': 409,
	'name taken': 409,
	'credentials rejected': 500,
	'microsoft unavailable': 502,
	'not connected': 500
};

// One stylesheet for every page, whose hash the content security policy names: no page runs a
// script, loads a file or lets another page frame it.
const STYLE = [
	'body{margin:0;font-family:system-ui,sans-serif;line-height:1.5;color:#1a1a1a;background:#fff}',
	'main{max-width:44rem;margin:0 auto;padding:2rem 1rem}',
	'h1{font-size:1.6rem}',
	'h2{font-size:1.2rem;margin-top:2rem}',
	'code{background:#f0f0f0;padding:0 .25em}',
	'.continue{display:inline-block;margin:1rem 0;padding:.6em 1.2em;border-radius:4px;background:#0b5cab;color:#fff;text-decoration:none;font-weight:600}',
	'.continue:focus-visible{outline:3px solid #1a1a1a;outline-offset:2px}',
	'.note{color:#444}'
].join('');

const CONTENT_SECURITY_POLICY = [
	"default-src 'none'",
	`style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`,
	"base-uri 'none'",
	"form-action 'none'",
	"frame-ancestors 'none'"
].join('; ');

export interface RenderedPage {
	readonly status: number;
	readonly language: Language;
	readonly html: string;
}

// Where the page goes where the platform also sets the tenant up: its button, which sends the browser
// to the onboarding app's page, and its link to the way by hand, which is the LINAGORA app's consent.
export interface SetupLinks {
	readonly continuePath: string;
	readonly byHandPath: string;
}

export interface ConnectPageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly expiresAt: Date;
	// Where the button goes, on the platform: it sends the browser to Microsoft's admin consent.
	readonly continuePath: string;
	readonly setup: SetupLinks | null;
}

export function renderConnectPage(language: Language, view: ConnectPageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const permissions = SIGN_IN_SCOPES.map(
		(scope) => `<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.permissions[scope])}</li>`
	);
	if (view.setup !== null) return renderSetupConnectPage(language, view, view.setup, permissions);
	const next = text.next.map((step) => `<li>${escapeHtml(step)}</li>`);
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectTitle, [
			`<h1>${escapeHtml(text.connectTitle)}</h1>`,
			`<p>${escapeHtml(text.connectIntro(view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.roleExplanation[view.role])}</p>`,
			`<h2>${escapeHtml(text.permissionsTitle)}</h2>`,
			`<p>${escapeHtml(text.permissionsIntro)}</p>`,
			`<ul>${permissions.join('')}</ul>`,
			`<h2>${escapeHtml(text.nextTitle)}</h2>`,
			`<ol>${next.join('')}</ol>`,
			`<p><a class="continue" href="${escapeHtml(view.continuePath)}">${escapeHtml(text.continueLabel)}</a></p>`,
			`<p class="note">${escapeHtml(text.validity(view.expiresAt, FORMATS[language]))}</p>`
		])
	};
}

// The page of a platform that also sets the tenant up: what the session does, the permissions of the
// onboarding app, which Microsoft's page shows, and the six that the platform grants the LINAGORA app
// for the whole tenant, which Microsoft's page does not show.
function renderSetupConnectPage(
	language: Language,
	view: ConnectPageView,
	setup: SetupLinks,
	permissions: readonly string[]
): RenderedPage {
	const text = CATALOGUES[language].connection;
	const onboarding = [...SESSION_SCOPES, GRANT_SCOPE].map(
		(scope) =>
			`<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.setup.onboardingPermissions[scope])}</li>`
	);
	const next = text.setup.next.map((step) => `<li>${escapeHtml(step)}</li>`);
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectTitle, [
			`<h1>${escapeHtml(text.connectTitle)}</h1>`,
			`<p>${escapeHtml(text.connectIntro(view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.roleExplanation[view.role])}</p>`,
			`<h2>${escapeHtml(text.setup.title)}</h2>`,
			`<p>${escapeHtml(text.setup.intro)}</p>`,
			`<p>${escapeHtml(text.setup.roles)}</p>`,
			`<h2>${escapeHtml(text.setup.onboardingTitle)}</h2>`,
			`<p>${escapeHtml(text.setup.onboardingIntro)}</p>`,
			`<ul>${onboarding.join('')}</ul>`,
			`<h2>${escapeHtml(text.setup.grantTitle)}</h2>`,
			`<p>${escapeHtml(text.setup.grantIntro)}</p>`,
			`<ul>${permissions.join('')}</ul>`,
			`<h2>${escapeHtml(text.nextTitle)}</h2>`,
			`<ol>${next.join('')}</ol>`,
			`<p><a class="continue" href="${escapeHtml(setup.continuePath)}">${escapeHtml(text.continueLabel)}</a></p>`,
			`<p class="note">${escapeHtml(text.setup.byHand)} <a href="${escapeHtml(setup.byHandPath)}">${escapeHtml(text.setup.byHandLabel)}</a></p>`,
			`<p class="note">${escapeHtml(text.validity(view.expiresAt, FORMATS[language]))}</p>`
		])
	};
}

export interface ConnectedPageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly tenantName: string;
	readonly progress: BridgeProgress;
	// The platform's app registration, which the partner tenant's script takes as its -AppId.
	readonly appId: string;
	// What the platform's session did in the tenant, if one ran.
	readonly setup: SetupOutcome;
}

export function renderConnectedPage(language: Language, view: ConnectedPageView): RenderedPage {
	const text = CATALOGUES[language].connection;
	const steps =
		view.role === 'home'
			? [text.requireAssignmentStep, text.assignStep]
			: [text.requireAssignmentStep, text.inviteStep, text.assignGuestsStep];
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectedTitle, [
			`<h1>${escapeHtml(text.connectedTitle)}</h1>`,
			`<p>${escapeHtml(text.connectedIntro(view.tenantName, view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.progress[view.progress])}</p>`,
			...(view.setup.kind === 'by hand'
				? []
				: [
						`<p>${escapeHtml(view.setup.kind === 'done' ? text.setup.done : text.setup.incomplete[view.setup.step])}</p>`
					]),
			`<h2>${escapeHtml(text.leftTitle)}</h2>`,
			`<p>${escapeHtml(text.leftIntro)}</p>`,
			`<ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`,
			...(view.role === 'partner' ? [`<p>${escapeHtml(text.script(view.appId))}</p>`] : [])
		])
	};
}

// A tenant admin who declined the onboarding app goes on with the consent to the LINAGORA app, at
// the address that carries the leg already saved for Microsoft's answer.
export function renderDeclinedPage(language: Language, consentUrl: string): RenderedPage {
	const text = CATALOGUES[language].connection.setup;
	return {
		status: 200,
		language,
		html: renderDocument(language, text.declinedTitle, [
			`<h1>${escapeHtml(text.declinedTitle)}</h1>`,
			`<p>${escapeHtml(text.declinedMessage)}</p>`,
			`<p><a class="continue" href="${escapeHtml(consentUrl)}">${escapeHtml(text.declinedLabel)}</a></p>`
		])
	};
}

export function renderFailurePage(language: Language, failure: ConnectionFailure): RenderedPage {
	const { title, message } = CATALOGUES[language].connection.failures[failure];
	return {
		status: FAILURE_STATUS[failure],
		language,
		html: renderDocument(language, title, [
			`<h1>${escapeHtml(title)}</h1>`,
			`<p>${escapeHtml(message)}</p>`
		])
	};
}

export async function sendRenderedPage(
	reply: FastifyReply,
	page: RenderedPage
): Promise<FastifyReply> {
	return reply
		.code(page.status)
		.headers({
			// The URL of each page may hold a token: nothing keeps it, and nothing sends it on.
			'cache-control': 'no-store',
			'referrer-policy': 'no-referrer',
			'content-security-policy': CONTENT_SECURITY_POLICY,
			'x-content-type-options': 'nosniff',
			'x-frame-options': 'DENY',
			...makeLanguageHeaders(page.language)
		})
		.type('text/html; charset=utf-8')
		.send(page.html);
}

function renderDocument(language: Language, title: string, body: readonly string[]): string {
	return [
		'<!doctype html>',
		`<html lang="${language}">`,
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		`<title>${escapeHtml(title)}</title>`,
		`<style>${STYLE}</style>`,
		'</head>',
		'<body>',
		'<main>',
		...body,
		'</main>',
		'</body>',
		'</html>',
		''
	].join('\n');
}
