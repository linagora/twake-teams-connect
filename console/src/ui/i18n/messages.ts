import en from '@/locales/en.json';
import fr from '@/locales/fr.json';

export const LANGUAGES = ['en', 'fr'] as const;
export type Language = (typeof LANGUAGES)[number];

// The path of each text of the English dictionary, as `t` takes it: `home.title`.
type DottedKeys<T> = {
	[K in keyof T & string]: T[K] extends string ? K : `${K}.${DottedKeys<T[K]>}`;
}[keyof T & string];
export type MessageKey = DottedKeys<typeof en>;

type Shape<T> = { [K in keyof T]: T[K] extends string ? string : Shape<T[K]> };
type Same<A, B> =
	(<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;

// A key that one language has and the other lacks stops the type check, as the standard asks of
// the dictionaries: they hold the same keys.
export const DICTIONARIES_HAVE_THE_SAME_KEYS: Same<Shape<typeof en>, Shape<typeof fr>> = true;

export const DICTIONARIES: Readonly<Record<Language, object>> = { en, fr };

// The language of the first of the browser's languages that the console speaks, English otherwise.
export function detectLanguage(preferred: readonly string[]): Language {
	for (const tag of preferred) {
		const spoken = LANGUAGES.find((language) => language === tag.toLowerCase().split('-')[0]);
		if (spoken !== undefined) return spoken;
	}
	return 'en';
}
