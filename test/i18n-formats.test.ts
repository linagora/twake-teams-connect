import { describe, expect, it } from 'vitest';

import { FORMATS } from '../src/i18n/formats.js';
import { LANGUAGES, type Language } from './harness/languages.js';

// A test at the module, which the decision of 2026-12-22, "The tests of the texts and the formats of
// the seven languages stand at the module", allows: what the formats of each of the seven languages
// write, which a black box reaches in the language of its bridge and of its people, a few at a time.

// Intl separates a number from its unit, and the groups of its digits, with a space of one width
// or another by language: the tests read them all as one space.
function read(text: string): string {
	return text.replace(/\s/gu, ' ');
}

// 512 bytes, 12,345 bytes, 999,960 bytes, which round to 1,000 kilobytes and so read in
// megabytes, and 3 billion bytes.
const SIZES: Readonly<Record<Language, readonly string[]>> = {
	de: ['512 Byte', '12,3 kB', '1 MB', '3 GB'],
	en: ['512 byte', '12.3 kB', '1 MB', '3 GB'],
	es: ['512 B', '12,3 kB', '1 MB', '3 GB'],
	fr: ['512 o', '12,3 ko', '1 Mo', '3 Go'],
	it: ['512 byte', '12,3 kB', '1 MB', '3 GB'],
	ru: ['512 Б', '12,3 кБ', '1 МБ', '3 ГБ'],
	vi: ['512 byte', '12,3 kB', '1 MB', '3 GB']
};

const LISTS: Readonly<Record<Language, string>> = {
	de: 'A, B und C',
	en: 'A, B, and C',
	es: 'A, B y C',
	fr: 'A, B et C',
	it: 'A, B e C',
	ru: 'A, B и C',
	vi: 'A, B và C'
};

const COUNTS: Readonly<Record<Language, string>> = {
	de: '1.234.567',
	en: '1,234,567',
	es: '1.234.567',
	fr: '1 234 567',
	it: '1.234.567',
	ru: '1 234 567',
	vi: '1.234.567'
};

// The 19th of December at noon UTC, and the evening of the 31st, which Paris already reads as the
// first of January.
const DAYS: Readonly<Record<Language, readonly [string, string]>> = {
	de: ['19. Dezember', '1. Januar'],
	en: ['December 19', 'January 1'],
	es: ['19 de diciembre', '1 de enero'],
	fr: ['19 décembre', '1er janvier'],
	it: ['19 dicembre', '1 gennaio'],
	ru: ['19 декабря', '1 января'],
	vi: ['19 tháng 12', '1 tháng 1']
};

const FORMS = { one: 'one', few: 'few', many: 'many', other: 'other' };

describe('the formats of a language', () => {
	it('writes a size as the language writes it, in the largest unit it reaches once rounded', () => {
		for (const language of LANGUAGES) {
			expect(
				[512, 12_345, 999_960, 3_000_000_000].map((bytes) => read(FORMATS[language].size(bytes))),
				language
			).toEqual(SIZES[language]);
		}
	});

	it('joins a list with the language’s own word for and', () => {
		for (const language of LANGUAGES) {
			expect(FORMATS[language].list(['A', 'B', 'C']), language).toBe(LISTS[language]);
		}
	});

	it('writes a number with the language’s own grouping of digits', () => {
		for (const language of LANGUAGES) {
			expect(read(FORMATS[language].count(1_234_567)), language).toBe(COUNTS[language]);
		}
		expect(FORMATS.de.count(1_234)).toBe('1.234');
		expect(read(FORMATS.fr.count(1_234))).toBe('1 234');
		expect(FORMATS.es.count(1_234)).toBe('1234');
	});

	it('gives the form of a noun that the language’s plural categories pick for a count', () => {
		expect([1, 2, 5, 21].map((count) => FORMATS.ru.plural(count, FORMS))).toEqual([
			'one',
			'few',
			'many',
			'one'
		]);
		expect([0, 1, 2].map((count) => FORMATS.fr.plural(count, FORMS))).toEqual([
			'one',
			'one',
			'other'
		]);
		expect([0, 1, 2].map((count) => FORMATS.en.plural(count, FORMS))).toEqual([
			'other',
			'one',
			'other'
		]);
		expect([0, 1, 2, 5].map((count) => FORMATS.vi.plural(count, FORMS))).toEqual([
			'other',
			'other',
			'other',
			'other'
		]);
	});

	it('falls back to the other form when a text gives none for the category a count picks', () => {
		expect(FORMATS.ru.plural(5, { one: 'file', other: 'files' })).toBe('files');
		expect(FORMATS.ru.plural(21, { one: 'file', other: 'files' })).toBe('file');
	});

	it('writes a day in Paris time as the language writes it, with the 1er of French alone', () => {
		const noon = new Date(Date.UTC(2026, 11, 19, 12));
		const newYearsEve = new Date(Date.UTC(2026, 11, 31, 23, 30));
		for (const language of LANGUAGES) {
			expect(
				[noon, newYearsEve].map((at) => read(FORMATS[language].day(at))),
				language
			).toEqual(DAYS[language]);
		}
	});

	it('writes the day and the hour of a date in UTC, whatever the time zone of the machine', () => {
		const lateEvening = new Date(Date.UTC(2026, 11, 28, 23, 30));
		expect(read(FORMATS.fr.date(lateEvening))).toBe('28 décembre 2026 à 23:30 UTC');
		expect(read(FORMATS.en.date(lateEvening))).toBe('December 28, 2026 at 11:30 PM UTC');
	});

	it('writes the first of a month in a date as in a day, with the 1er of French alone, and the other languages as Intl does, their spaces included', () => {
		const firstOfMonth = new Date(Date.UTC(2027, 0, 1, 23, 13));
		expect(read(FORMATS.fr.date(firstOfMonth))).toBe('1er janvier 2027 à 23:13 UTC');
		for (const language of LANGUAGES.filter((other) => other !== 'fr')) {
			const dates = new Intl.DateTimeFormat(language, {
				dateStyle: 'long',
				timeStyle: 'short',
				timeZone: 'UTC'
			});
			expect(FORMATS[language].date(firstOfMonth), language).toBe(
				`${dates.format(firstOfMonth)} UTC`
			);
		}
		// The 21st holds a 1 and is not the first.
		expect(read(FORMATS.fr.date(new Date(Date.UTC(2027, 0, 21, 1, 1))))).toBe(
			'21 janvier 2027 à 01:01 UTC'
		);
	});
});
