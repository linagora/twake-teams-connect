import { createHash } from 'node:crypto';
import type { FastifyReply } from 'fastify';

import { escapeHtml } from '../../infra/html.js';
import { SIGN_IN_SCOPES } from '../../product/port.js';
import type { ConnectionFailure, ConnectionRole } from '../schema.js';
import { TEXTS, type Language } from './texts.js';
import type { BridgeProgress } from './tenants.js';

// The pages a connection URL opens, and the callbacks of Microsoft end on, which the platform
// renders: a tenant admin has no Twake account and runs no application. Each is in French or in
// English, as the browser asks.

// The platform's own language, for a browser that asks for neither: the bridge bot's.
const DEFAULT_LANGUAGE: Language = 'fr';

const LANGUAGES: readonly Language[] = ['fr', 'en'];

// The language the browser prefers among those the pages have: its Accept-Language header lists
// language tags, each with a weight (RFC 9110, section 12.5.4).
export function pickLanguage(acceptLanguage: string | undefined): Language {
	const asked = (acceptLanguage ?? '').split(',').flatMap((part, position) => {
		const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim().toLowerCase());
		const weight = parameters.find((parameter) => parameter.startsWith('q='));
		const quality = weight === undefined ? 1 : Number(weight.slice(2));
		const language = LANGUAGES.find(
			(candidate) => tag === candidate || tag.startsWith(`${candidate}-`)
		);
		return language === undefined || !(quality > 0) ? [] : [{ language, quality, position }];
	});
	asked.sort((one, other) => other.quality - one.quality || one.position - other.position);
	return asked[0]?.language ?? DEFAULT_LANGUAGE;
}

const FAILURE_STATUS: Readonly<Record<ConnectionFailure, number>> = {
	unknown: 404,
	used: 410,
	expired: 410,
	revoked: 410,
	'step expired': 400,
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

export interface ConnectPageView {
	readonly organization: string;
	readonly role: ConnectionRole;
	readonly expiresAt: Date;
	// Where the button goes, on the platform: it sends the browser to Microsoft's admin consent.
	readonly continuePath: string;
}

export function renderConnectPage(language: Language, view: ConnectPageView): RenderedPage {
	const text = TEXTS[language];
	const permissions = SIGN_IN_SCOPES.map(
		(scope) => `<li><code>${escapeHtml(scope)}</code> ${escapeHtml(text.permissions[scope])}</li>`
	);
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
			`<p class="note">${escapeHtml(text.validity(formatDate(language, view.expiresAt)))}</p>`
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
}

export function renderConnectedPage(language: Language, view: ConnectedPageView): RenderedPage {
	const text = TEXTS[language];
	const steps =
		view.role === 'home'
			? [text.requireAssignmentStep, text.assignStep]
			: [text.requireAssignmentStep, text.inviteStep, text.teamStep, text.assignGuestsStep];
	return {
		status: 200,
		language,
		html: renderDocument(language, text.connectedTitle, [
			`<h1>${escapeHtml(text.connectedTitle)}</h1>`,
			`<p>${escapeHtml(text.connectedIntro(view.tenantName, view.organization, text.rolePhrase[view.role]))}</p>`,
			`<p>${escapeHtml(text.progress[view.progress])}</p>`,
			`<h2>${escapeHtml(text.leftTitle)}</h2>`,
			`<p>${escapeHtml(text.leftIntro)}</p>`,
			`<ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`,
			...(view.role === 'partner' ? [`<p>${escapeHtml(text.script(view.appId))}</p>`] : [])
		])
	};
}

export function renderFailurePage(language: Language, failure: ConnectionFailure): RenderedPage {
	const { title, message } = TEXTS[language].failures[failure];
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
			'content-language': page.language,
			'x-content-type-options': 'nosniff',
			'x-frame-options': 'DENY',
			vary: 'accept-language'
		})
		.type('text/html; charset=utf-8')
		.send(page.html);
}

// In UTC, as every time of the platform: the tenant admin may be anywhere.
function formatDate(language: Language, date: Date): string {
	const formatted = new Intl.DateTimeFormat(language, {
		dateStyle: 'long',
		timeStyle: 'short',
		timeZone: 'UTC'
	}).format(date);
	return `${formatted} UTC`;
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
