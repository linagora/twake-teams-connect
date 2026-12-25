import type { Language } from '@/ui/i18n/messages';

// How a language writes the first of a month, where it writes it otherwise than as the number of the
// day that Intl gives: French alone, as on the platform's pages (`src/i18n/formats.ts`).
type FirstsOfMonth = Partial<Record<Language, string>>;

const FIRST_OF_MONTH: Readonly<FirstsOfMonth> = { fr: '1er' };

// The time as the format of the language writes it, with the first of a month as the language does. A
// language with nothing to correct keeps what `format` gives, whose spaces differ from its parts' in
// English.
export function writeDate(format: Intl.DateTimeFormat, lang: Language, iso: string): string {
	const date = new Date(iso);
	const firstOfMonth = FIRST_OF_MONTH[lang];
	if (firstOfMonth === undefined) return format.format(date);
	return format
		.formatToParts(date)
		.map(({ type, value }) => (type === 'day' && value === '1' ? firstOfMonth : value))
		.join('');
}
