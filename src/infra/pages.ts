import { createHash } from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { CATALOGUES, type PageText } from '../i18n/catalogue.js';
import { pickLanguage, type Language } from '../i18n/languages.js';
import { normalizePageSpaces } from '../i18n/typography.js';
import { escapeHtml } from './html.js';

// The pages that the bridge and the platform render for a browser, the console's apart: one document, one
// stylesheet and one set of headers for all of them, so that the person who links their Teams account and
// the tenant admin who connects a tenant read pages that look alike.

// A page that says one thing, in the one language the browser's Accept-Language header prefers among the
// seven, and that leads back to Twake Chat where it has the address.
export interface Page {
	readonly status: number;
	readonly language: Language;
	readonly title: string;
	readonly message: string;
	readonly backTo: string | null;
}

// The language the request's browser prefers among the seven, French when it names none.
export function readLanguage(request: FastifyRequest): Language {
	return pickLanguage(request.headers['accept-language']);
}

export function makePage(
	language: Language,
	status: number,
	text: PageText,
	backTo: string | null = null
): Page {
	return { status, language, title: text.title, message: text.message, backTo };
}

// What every page says of its language besides its document: the language for the browser, and
// that the page changes with the reader's Accept-Language, so that no cache gives it to a reader of
// another language.
function makeLanguageHeaders(language: Language): Record<string, string> {
	return { 'content-language': language, vary: 'accept-language' };
}

export async function sendPage(reply: FastifyReply, page: Page): Promise<FastifyReply> {
	const { status, language, title, message, backTo } = page;
	const { backToTwakeChat } = CATALOGUES[language].common;
	const body = [
		`<h1>${escapeHtml(title)}</h1>`,
		`<p>${escapeHtml(message)}</p>`,
		...(backTo === null
			? []
			: [
					`<p><a class="continue" href="${escapeHtml(backTo)}">${escapeHtml(backToTwakeChat)}</a></p>`
				])
	];
	return sendRenderedPage(reply, {
		status,
		language,
		html: renderDocument(language, title, body)
	});
}

// One stylesheet for every page, whose hash the content security policy names: no page runs a
// script, loads a file or lets another page frame it.
const STYLE = [
	'body{margin:0;font-family:system-ui,sans-serif;line-height:1.5;color:#1a1a1a;background:#fff}',
	'main{max-width:44rem;margin:0 auto;padding:2rem 1rem}',
	'h1{font-size:1.6rem}',
	'h2{font-size:1.2rem;margin-top:2rem}',
	'code{background:#f0f0f0;padding:0 .25em}',
	'.continue{display:inline-block;margin:1rem 0;padding:.6em 1.2em;border-radius:4px;background:#0b5cab;color:#fff;text-decoration:none;font-weight:600}',
	'button.continue{border:0;font:inherit;font-weight:600;cursor:pointer}',
	'.continue:focus-visible{outline:3px solid #1a1a1a;outline-offset:2px}',
	'.note{color:#444}'
].join('');

// A page that holds no form lets none send anywhere, and the page that holds the boxes of an update URL lets
// its form send to the platform alone. The form's answer is a page of the platform too, which carries the
// redirect to Microsoft: a browser stops a form that a 302 answers with another origin, and stops one that
// a first origin's redirect sends to a third, as Microsoft does for a federated tenant (docs/decisions.md,
// 2026-12-25).
function makeContentSecurityPolicy(hasForm: boolean): string {
	return [
		"default-src 'none'",
		`style-src 'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`,
		"base-uri 'none'",
		`form-action ${hasForm ? "'self'" : "'none'"}`,
		"frame-ancestors 'none'"
	].join('; ');
}

const CONTENT_SECURITY_POLICY = makeContentSecurityPolicy(false);
const CONTENT_SECURITY_POLICY_OF_A_FORM = makeContentSecurityPolicy(true);

// What a page of a bridge goes with once the platform relays it, on the origin of its console: the
// policy of every page, in a sandbox, which gives the page an origin of its own whatever the bridge
// said.
export const SANDBOXED_PAGE_CONTENT_SECURITY_POLICY = `sandbox; ${CONTENT_SECURITY_POLICY}`;

// What a file goes with, whatever its type: the browser runs nothing the file holds, while a PDF and
// an image still show (Chrome, 2026-12-12: docs/research/2026-12-12-file-url-headers.md).
export const FILE_CONTENT_SECURITY_POLICY =
	"sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'";

export interface RenderedPage {
	readonly status: number;
	readonly language: Language;
	readonly html: string;
	// Whether the page holds a form, which its content security policy then lets send to the platform.
	readonly hasForm?: boolean;
}

export async function sendRenderedPage(
	reply: FastifyReply,
	page: RenderedPage
): Promise<FastifyReply> {
	return reply
		.code(page.status)
		.headers({
			// The URL of a page may hold a token, or the secret of a file URL: nothing keeps it, and nothing
			// sends it on.
			'cache-control': 'no-store',
			'referrer-policy': 'no-referrer',
			'content-security-policy':
				page.hasForm === true ? CONTENT_SECURITY_POLICY_OF_A_FORM : CONTENT_SECURITY_POLICY,
			'x-content-type-options': 'nosniff',
			'x-frame-options': 'DENY',
			...makeLanguageHeaders(page.language)
		})
		.type('text/html; charset=utf-8')
		.send(page.html);
}

// How a page asks the browser to read again: after some seconds, the page itself, or at once another address.
export type PageRefresh = number | { readonly url: string };

export function renderDocument(
	language: Language,
	title: string,
	body: readonly string[],
	refresh: PageRefresh | null = null
): string {
	const document = [
		'<!doctype html>',
		`<html lang="${language}">`,
		'<head>',
		'<meta charset="utf-8">',
		...(refresh === null
			? []
			: [
					typeof refresh === 'number'
						? `<meta http-equiv="refresh" content="${refresh}">`
						: `<meta http-equiv="refresh" content="0;url=${escapeHtml(refresh.url)}">`
				]),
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
	return normalizePageSpaces(language, document);
}
