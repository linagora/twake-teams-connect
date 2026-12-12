import type { FastifyReply } from 'fastify';

import { escapeHtml } from './html.js';

// A page a browser sees, in French like the bridge bot. None caches, and none sends its address on
// as a referrer: a sign-in URL's token is in it.
export interface Page {
	readonly status: number;
	readonly title: string;
	readonly message: string;
	readonly backTo: string | null;
}

export async function sendPage(reply: FastifyReply, page: Page): Promise<FastifyReply> {
	const back =
		page.backTo === null
			? ''
			: `<p><a href="${escapeHtml(page.backTo)}">Retourner dans Twake Chat</a></p>\n`;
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
				`${back}</html>`
			].join('\n')
		);
}
