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
// A list nested deeper than this indents its items as deep: a message may nest as many lists as it has
// tags, and the indentation of each item would then follow the square of the message's size.
const MAX_INDENT_LEVELS = 8;

interface List {
	readonly ordered: boolean;
	next: number;
}

interface OpenAnchor {
	readonly href: string | null;
	// How many parts the output held when the anchor opened: its text is the parts that follow.
	readonly start: number;
}

// Where the output's last line stands, kept as text is appended: it opens to text while it holds
// spaces only, then at most one list marker, "•" or a number and its dot, then spaces again.
type LineState = 'indent' | 'number' | 'marked' | 'text';

function advanceLine(state: LineState, text: string, from: number): LineState {
	let next = state;
	for (let index = from; index < text.length && next !== 'text'; index += 1) {
		next = readLineChar(next, text.charAt(index));
	}
	return next;
}

function readLineChar(state: LineState, char: string): LineState {
	const isDigit = char >= '0' && char <= '9';
	switch (state) {
		case 'indent':
			if (char === ' ') return 'indent';
			if (char === '•') return 'marked';
			return isDigit ? 'number' : 'text';
		case 'number':
			if (char === '.') return 'marked';
			return isDigit ? 'number' : 'text';
		case 'marked':
			return char === ' ' ? 'marked' : 'text';
		case 'text':
			return 'text';
	}
}

// A message's body as plain text: HTML, as the Teams client writes it, keeps its line breaks, its
// preformatted text as written, its list items, marked with "•" or their number, its emojis, and
// its anchors' targets after their text.
export function computePlainText(body: MessageBody): string {
	if (body.contentType === 'text') return body.content.trim();
	// The output is kept as parts, with the state of its last line, which each append updates and
	// nothing reads back: a message may hold as many text nodes as it has characters, and the cost of
	// each must not grow with what the output holds already.
	const parts: string[] = [];
	let lineState: LineState = 'indent';
	let endsWithNewline = false;
	let hidden = 0;
	let preformatted = 0;
	const lists: List[] = [];
	const anchors: OpenAnchor[] = [];

	const append = (text: string): void => {
		if (text === '') return;
		parts.push(text);
		const lastBreak = text.lastIndexOf('\n');
		lineState = advanceLine(lastBreak === -1 ? lineState : 'indent', text, lastBreak + 1);
		endsWithNewline = lastBreak === text.length - 1;
	};
	const breakLine = (): void => {
		if (parts.length > 0 && !endsWithNewline) append('\n');
	};
	const isAtLineStart = (): boolean => lineState === 'indent' || lineState === 'marked';

	const parser = new Parser(
		{
			onopentag: (name, attributes) => {
				const emoji = EMOJIS.get(name);
				if (hidden === 0 && emoji !== undefined && attributes['alt'] !== undefined) {
					append(emoji(attributes['alt']));
				}
				if (HIDDEN.has(name) || emoji !== undefined) hidden += 1;
				if (hidden > 0) return;
				if (name === 'pre') preformatted += 1;
				if (name === 'br') append('\n');
				if (BLOCKS.has(name)) breakLine();
				if ((name === 'td' || name === 'th') && !isAtLineStart()) append(' ');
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
					append('  '.repeat(Math.min(Math.max(0, lists.length - 1), MAX_INDENT_LEVELS)) + marker);
				}
				if (name === 'a') anchors.push({ href: attributes['href'] ?? null, start: parts.length });
			},
			ontext: (text) => {
				if (hidden > 0) return;
				if (preformatted > 0) {
					append(text);
					return;
				}
				const collapsed = text.replace(/[ \t\n\r\f]+/g, ' ');
				append(isAtLineStart() ? collapsed.trimStart() : collapsed);
			},
			onclosetag: (name) => {
				if (HIDDEN.has(name) || EMOJIS.has(name)) hidden -= 1;
				if (hidden > 0) return;
				if (name === 'pre') preformatted -= 1;
				if (name === 'a') {
					const anchor = anchors.pop();
					const target = anchor === undefined ? null : findShownTarget(anchor.href);
					const text = anchor === undefined ? '' : parts.slice(anchor.start).join('').trim();
					if (target !== null && text !== target && `mailto:${text}` !== target) {
						append(` (${target})`);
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
	return parts
		.join('')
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
