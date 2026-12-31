import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';

import { computePlainText } from '../src/modules/bridging/text.js';

// How a Teams message's HTML becomes the plain text of its Matrix message. No Docker: the function is
// pure.

// The most a chat message holds: "Approximately 100 KB per post", base64 images apart (Limits and
// specifications for Microsoft Teams, updated 2026-12-15, read 2026-12-31).
const LARGEST_MESSAGE = 100 * 1024;
// A message of that size converts in a few milliseconds: the room left is for a loaded runner.
const TIME_LIMIT_MS = 1_000;

interface Shape {
	readonly name: string;
	readonly html: string;
	readonly text: string;
}

// As many copies of a unit as fit in the largest message after its fixed parts.
function countUnits(unit: string, fixedLength = 0): number {
	return Math.floor((LARGEST_MESSAGE - fixedLength) / unit.length);
}

function repeatLines(line: string, count: number): string {
	return Array.from({ length: count }, () => line).join('\n');
}

function makeShapes(): readonly Shape[] {
	const items = countUnits('<li>x');
	const words = countUnits('x<br>');
	const entities = countUnits('&lt;');
	const cells = countUnits('<td>x', '<table><tr>'.length);
	const anchors = countUnits('<a href="https://a.example/x">t</a>');
	// A level of nesting is a list that opens, and an item in it.
	const levels = countUnits('<ul><li>x');
	// A run of spaces as long as the message allows, which text follows in a few nodes.
	const spaces = LARGEST_MESSAGE / 2;
	return [
		{
			name: 'list items that never end',
			html: '<li>x'.repeat(items),
			text: repeatLines('• x', items)
		},
		{
			name: 'words between line breaks',
			html: 'x<br>'.repeat(words),
			text: repeatLines('x', words)
		},
		{
			name: 'a text node for each entity',
			html: '&lt;'.repeat(entities),
			text: '<'.repeat(entities)
		},
		{
			name: 'table cells',
			html: `<table><tr>${'<td>x'.repeat(cells)}`,
			text: repeatLines('x', cells).replaceAll('\n', ' ')
		},
		{
			name: 'anchors that name their target',
			html: '<a href="https://a.example/x">t</a>'.repeat(anchors),
			text: 't (https://a.example/x)'.repeat(anchors)
		},
		{
			name: 'lists nested as deep as there are tags',
			html: '<ul>'.repeat(levels) + '<li>x'.repeat(levels),
			text: repeatLines(`${' '.repeat(16)}• x`, levels)
		},
		{
			name: 'a run of spaces in preformatted text, then text',
			html: `<pre>\n${' '.repeat(spaces)}x</pre>&lt;&lt;&lt;`,
			text: `${' '.repeat(spaces)}x\n<<<`
		},
		{
			name: 'a run of spaces in an emoji, then text',
			html: `<emoji alt="\n${' '.repeat(spaces)}"></emoji><b>x</b><b>x</b><b>x</b>`,
			text: `${' '.repeat(spaces)}xxx`
		}
	];
}

function convert(html: string): { readonly text: string; readonly elapsedMs: number } {
	const startedAt = performance.now();
	const text = computePlainText({ contentType: 'html', content: html });
	return { text, elapsedMs: performance.now() - startedAt };
}

describe('the plain text of a Teams message', () => {
	it.each(makeShapes())(
		'comes in well under a second for a message of the largest size that holds $name',
		({ html, text }) => {
			const converted = convert(html);

			expect(converted.text.length).toBe(text.length);
			expect(converted.text === text).toBe(true);
			expect(converted.elapsedMs).toBeLessThan(TIME_LIMIT_MS);
		}
	);

	it('comes in well under a second for many text nodes after a run of spaces at the start of a line', () => {
		const html = `<pre>\n${' '.repeat(4_000)}x</pre>${'&lt;'.repeat(1_000)}`;

		const converted = convert(html);

		expect(converted.text).toBe(`${' '.repeat(4_000)}x\n${'<'.repeat(1_000)}`);
		expect(converted.elapsedMs).toBeLessThan(TIME_LIMIT_MS);
	});

	it('marks a list item with a bullet or its number and indents a nested list, without doubling the space after a marker', () => {
		expect(
			computePlainText({
				contentType: 'html',
				content: '<ul><li> a<ul><li> b</li></ul></li></ul><ol start="9"><li> c<li>d</ol>'
			})
		).toBe('• a\n  • b\n9. c\n10. d');
	});

	it('indents a list no deeper than a few levels', () => {
		const deep = `${'<ul>'.repeat(20)}<li>x`;

		expect(computePlainText({ contentType: 'html', content: deep })).toBe(`${' '.repeat(16)}• x`);
	});

	it('keeps preformatted text as written and starts the text that follows it on a line of its own', () => {
		expect(
			computePlainText({ contentType: 'html', content: '<pre>a\n   b</pre> after <b>x</b>' })
		).toBe('a\n   b\nafter x');
	});

	it('spaces the cells of a row, and leaves no space before the first one', () => {
		expect(
			computePlainText({
				contentType: 'html',
				content: '<table><tr><td>a</td><td>b</td></tr><tr><th> c</th><td>d</td></tr></table>'
			})
		).toBe('a b\nc d');
	});

	it('shows an emoji as itself, and the text after an emoji that ends a line as the start of the next', () => {
		expect(
			computePlainText({
				contentType: 'html',
				content:
					'<p>Merci <emoji alt="😀"></emoji></p><p> <customemoji alt="party"></customemoji> ok</p>'
			})
		).toBe('Merci 😀\n:party: ok');
	});
});
