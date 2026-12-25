import type { FastifyReply, FastifyRequest } from 'fastify';

import { CATALOGUES, type PageText } from '../i18n/catalogue.js';
import { pickLanguage, type Language } from '../i18n/languages.js';
import { normalizePageSpaces } from '../i18n/typography.js';
import { escapeHtml } from './html.js';

// A page a browser sees, in the one language its Accept-Language header prefers among the seven.
// None caches, and none sends its address on as a referrer: a sign-in URL's token and a file URL's
// secret are in theirs.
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
export function makeLanguageHeaders(language: Language): Record<string, string> {
	return { 'content-language': language, vary: 'accept-language' };
}

export async function sendPage(reply: FastifyReply, page: Page): Promise<FastifyReply> {
	const back =
		page.backTo === null
			? ''
			: `<p><a href="${escapeHtml(page.backTo)}">${escapeHtml(CATALOGUES[page.language].common.backToTwakeChat)}</a></p>\n`;
	return reply
		.code(page.status)
		.headers({
			'cache-control': 'no-store',
			'referrer-policy': 'no-referrer',
			...makeLanguageHeaders(page.language)
		})
		.type('text/html; charset=utf-8')
		.send(
			normalizePageSpaces(
				page.language,
				[
					'<!doctype html>',
					`<html lang="${page.language}">`,
					'<meta charset="utf-8">',
					`<title>${escapeHtml(page.title)}</title>`,
					`<h1>${escapeHtml(page.title)}</h1>`,
					`<p>${escapeHtml(page.message)}</p>`,
					`${back}</html>`
				].join('\n')
			)
		);
}
