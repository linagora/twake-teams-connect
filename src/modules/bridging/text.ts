import { Parser } from 'htmlparser2';

import type { MessageBody } from '../../product/port.js';

// Elements that start and end a line of their own.
const BLOCKS = new Set([
	'p',
	'div',
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'blockquote',
	'pre',
	'ul',
	'ol',
	'li',
	'table',
	'tr',
	'hr'
]);
// Elements whose content is not text a reader sees.
const HIDDEN = new Set(['script', 'style', 'head', 'title']);
// Teams writes an emoji as an empty element whose alt holds the emoji, or for a custom emoji its
// name (Get chatMessage, example 4, Microsoft Learn, updated 2025-07-23, read 2026-12-05).
const EMOJIS = new Map<string, (alt: string) => string>([
	['emoji', (alt) => alt],
	['customemoji', (alt) => `:${alt}:`]
]);
// An anchor's target is kept when it is one of these, and differs from the anchor's text.
const SHOWN_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

interface List {
	readonly ordered: boolean;
	next: number;
}

interface OpenAnchor {
	readonly href: string | null;
	// Where the anchor's text starts in the output.
	readonly start: number;
}

// A message's body as plain text: HTML, as the Teams client writes it, keeps its line breaks, its
// preformatted text as written, its list items, marked with "•" or their number, its emojis, and
// its anchors' targets after their text.
export function computePlainText(body: MessageBody): string {
	if (body.contentType === 'text') return body.content.trim();
	let output = '';
	let hidden = 0;
	let preformatted = 0;
	const lists: List[] = [];
	const anchors: OpenAnchor[] = [];

	const breakLine = (): void => {
		if (output !== '' && !output.endsWith('\n')) output += '\n';
	};
	const isAtLineStart = (): boolean => /(?:^|\n) *(?:•|\d+\.)? *$/.test(output);

	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				const emoji = EMOJIS.get(name);
				if (hidden === 0 && emoji !== undefined && attributes['alt'] !== undefined) {
					output += emoji(attributes['alt']);
				}
				if (HIDDEN.has(name) || emoji !== undefined) hidden += 1;
				if (hidden > 0) return;
				if (name === 'pre') preformatted += 1;
				if (name === 'br') output += '\n';
				if (BLOCKS.has(name)) breakLine();
				if ((name === 'td' || name === 'th') && !isAtLineStart()) output += ' ';
				if (name === 'ul' || name === 'ol') {
					const start = Number.parseInt(attributes['start'] ?? '1', 10);
					lists.push({ ordered: name === 'ol', next: Number.isNaN(start) ? 1 : start });
				}
				if (name === 'li') {
					const list = lists.at(-1);
					let marker = '• ';
					if (list?.ordered === true) {
						marker = `${list.next}. `;
						list.next += 1;
					}
					output += '  '.repeat(Math.max(0, lists.length - 1)) + marker;
				}
				if (name === 'a') anchors.push({ href: attributes['href'] ?? null, start: output.length });
			},
			ontext: (text) => {
				if (hidden > 0) return;
				if (preformatted > 0) {
					output += text;
					return;
				}
				const collapsed = text.replace(/[ \t\n\r\f]+/g, ' ');
				output += isAtLineStart() ? collapsed.trimStart() : collapsed;
			},
			onclosetag: (name) => {
				if (HIDDEN.has(name) || EMOJIS.has(name)) hidden -= 1;
				if (hidden > 0) return;
				if (name === 'pre') preformatted -= 1;
				if (name === 'a') {
					const anchor = anchors.pop();
					const target = anchor === undefined ? null : findShownTarget(anchor.href);
					const text = anchor === undefined ? '' : output.slice(anchor.start).trim();
					if (target !== null && text !== target && `mailto:${text}` !== target) {
						output += ` (${target})`;
					}
				}
				if (name === 'ul' || name === 'ol') lists.pop();
				if (BLOCKS.has(name)) breakLine();
			}
		},
		// An emoji written <emoji alt="…"/> ends where it starts, like the one written with its end tag.
		{ decodeEntities: true, recognizeSelfClosing: true }
	);
	parser.write(body.content);
	parser.end();
	return output
		.split('\n')
		.map((line) => line.trimEnd())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.replace(/^\n+|\n+$/g, '');
}

function findShownTarget(href: string | null): string | null {
	if (href === null || !URL.canParse(href)) return null;
	return SHOWN_PROTOCOLS.has(new URL(href).protocol) ? href : null;
}
