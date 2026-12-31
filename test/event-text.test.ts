import { describe, expect, it } from 'vitest';

import { fitEventText, isCutText, MAX_EVENT_TEXT_BYTES } from '../src/homeserver/event-text.js';

// The mark of a cut text, " […]", in bytes.
const MARK_BYTES = 6;

function measure(text: string): number {
	return Buffer.byteLength(JSON.stringify(text)) - 2;
}

describe('the text of an event', () => {
	it('stays whole up to the bound, whatever its characters take in JSON', () => {
		for (const text of ['', 'Bonjour', 'a'.repeat(MAX_EVENT_TEXT_BYTES), '\n'.repeat(29_000)]) {
			expect(fitEventText(text)).toEqual({ text, isCut: false });
		}
	});

	it('is cut within the bound when it is longer, between two characters, and says so', () => {
		for (const char of ['a', 'é', '\n', '"', '\u0001', '€', '😮']) {
			const { text, isCut } = fitEventText(char.repeat(MAX_EVENT_TEXT_BYTES + 1));

			const kept = text.slice(0, -' […]'.length);
			expect(isCut).toBe(true);
			expect(isCutText(text)).toBe(true);
			expect(measure(text)).toBeLessThanOrEqual(MAX_EVENT_TEXT_BYTES);
			// One character more would not have fitted.
			expect(measure(kept) + measure(char) + MARK_BYTES).toBeGreaterThan(MAX_EVENT_TEXT_BYTES);
			expect(kept).toBe(char.repeat(kept.length / char.length));
		}
	});

	it('takes the bound its caller gives', () => {
		expect(fitEventText('abcdefghij', 10)).toEqual({ text: 'abcdefghij', isCut: false });
		expect(fitEventText('abcdefghijk', 10)).toEqual({ text: 'abcd […]', isCut: true });
	});
});
