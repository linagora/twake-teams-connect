import type { FastifyReply } from 'fastify';

import { escapeHtml } from './html.js';

// A page a browser sees, in French like the bridge bot. None caches, and none sends its address on
// as a referrer: a sign-in URL's token and a file URL's secret are in theirs.
export interface Page {
	readonly status: number;
	readonly title: string;
	readonly message: string;
	readonly backTo: string | null;
}

// The words of a page in English, which a page that anyone may open shows after the French.
export interface PageInEnglish {
	readonly title: string;
	readonly message: string;
}

export async function sendPage(
	reply: FastifyReply,
	page: Page,
	english: PageInEnglish | null = null
): Promise<FastifyReply> {
	const back =
		page.backTo === null
			? ''
			: `<p><a href="${escapeHtml(page.backTo)}">Retourner dans Twake Chat</a></p>\n`;
	const inEnglish =
		english === null
			? ''
			: `<h2 lang="en">${escapeHtml(english.title)}</h2>\n<p lang="en">${escapeHtml(english.message)}</p>\n`;
	return reply
		.code(page.status)
		.headers({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
		.type('text/html; charset=utf-8')
		.send(
			[
				'<!doctype html>',
				'<html lang="fr">',
				'<meta charset="utf-8">',
				`<title>${escapeHtml(page.title)}</title>`,
				`<h1>${escapeHtml(page.title)}</h1>`,
				`<p>${escapeHtml(page.message)}</p>`,
				`${back}${inEnglish}</html>`
			].join('\n')
		);
}
