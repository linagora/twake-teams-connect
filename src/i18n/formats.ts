import type { Language } from './languages.js';

// The units of a file's size, a thousand times larger each, as the bridge's notices count them.
const SIZE_UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte'] as const;

// The forms of a noun by the plural category of a count (CLDR). `other` is the one every language
// has, and the one a form that the language lacks falls back to.
export interface PluralForms {
	readonly zero?: string;
	readonly one?: string;
	readonly two?: string;
	readonly few?: string;
	readonly many?: string;
	readonly other: string;
}

// The one way each language writes what a text may hold besides words. A text never calls Intl
// itself: it takes the formats as its last parameter, so that a date, a size, a list and a count
// read the same on every page of a language.
export interface Formats {
	// A day and an hour in UTC, since the reader may be anywhere: 28 décembre 2026 à 19:24 UTC, and
	// 1er janvier 2027 à 19:24 UTC.
	readonly date: (date: Date) => string;
	// A day with no year, in Paris time, that of the platform's team, since a text that gives one
	// cannot know where its reader is: 19 décembre, and 1er janvier.
	readonly day: (date: Date) => string;
	// A size of a file in the largest unit it reaches once rounded: 999,96 ko reads 1 Mo.
	readonly size: (bytes: number) => string;
	// Items joined as the language joins a list: A, B et C.
	readonly list: (items: readonly string[]) => string;
	// A whole number, with the language's grouping of digits: 1 234.
	readonly count: (count: number) => string;
	// The form of a noun that fits a count: Russian has one, few, many and other, French one and
	// other, Vietnamese other alone.
	readonly plural: (count: number, forms: PluralForms) => string;
}

// How a language writes the first of a month, for each language that writes it otherwise than as
// the number of the day.
type FirstsOfMonth = Partial<Record<Language, string>>;

const FIRST_OF_MONTH: Readonly<FirstsOfMonth> = { fr: '1er' };

function makeFormats(language: Language): Formats {
	const dates = new Intl.DateTimeFormat(language, {
		dateStyle: 'long',
		timeStyle: 'short',
		timeZone: 'UTC'
	});
	const days = new Intl.DateTimeFormat(language, {
		day: 'numeric',
		month: 'long',
		timeZone: 'Europe/Paris'
	});
	const lists = new Intl.ListFormat(language, { type: 'conjunction' });
	const counts = new Intl.NumberFormat(language);
	const rules = new Intl.PluralRules(language);
	const firstOfMonth = FIRST_OF_MONTH[language];
	// The parts are not what `format` gives in every language: English and Russian get a narrow no-break
	// space there where `format` writes a plain one. A language with nothing to correct keeps `format`.
	const write = (format: Intl.DateTimeFormat, date: Date): string =>
		firstOfMonth === undefined
			? format.format(date)
			: format
					.formatToParts(date)
					.map(({ type, value }) => (type === 'day' && value === '1' ? firstOfMonth : value))
					.join('');
	return {
		date: (date) => `${write(dates, date)} UTC`,
		day: (date) => write(days, date),
		size: (bytes) => {
			let value = bytes;
			let unitIndex = 0;
			while (unitIndex < SIZE_UNITS.length - 1 && Math.round(value * 10) / 10 >= 1_000) {
				value /= 1_000;
				unitIndex += 1;
			}
			return new Intl.NumberFormat(language, {
				style: 'unit',
				unit: SIZE_UNITS[unitIndex],
				maximumFractionDigits: 1
			}).format(value);
		},
		list: (items) => lists.format(items),
		count: (count) => counts.format(count),
		plural: (count, forms) => forms[rules.select(count)] ?? forms.other
	};
}

export const FORMATS: Readonly<Record<Language, Formats>> = {
	de: makeFormats('de'),
	en: makeFormats('en'),
	es: makeFormats('es'),
	fr: makeFormats('fr'),
	it: makeFormats('it'),
	ru: makeFormats('ru'),
	vi: makeFormats('vi')
};
