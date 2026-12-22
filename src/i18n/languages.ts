// The seven languages of Twake's front ends, which the pages of the bridge and of the platform come
// in, in the order of their codes.
export const LANGUAGES = ['de', 'en', 'es', 'fr', 'it', 'ru', 'vi'] as const;

export type Language = (typeof LANGUAGES)[number];

// The language of a reader who names none of the seven, whose browser or caller does not, and of a
// bridge whose admin chose none: the bridge bot's.
export const DEFAULT_LANGUAGE: Language = 'fr';

// The language the browser prefers among the seven: its Accept-Language header lists language
// tags, each with a weight (RFC 9110, section 12.5.4). A regional variant gets its language, a
// language with a weight of 0 is one the browser refuses, and a wildcard names none.
export function pickLanguage(acceptLanguage: string | undefined): Language {
	const asked = (acceptLanguage ?? '').split(',').flatMap((part, position) => {
		const [tag = '', ...parameters] = part.split(';').map((piece) => piece.trim().toLowerCase());
		const weight = parameters.find((parameter) => parameter.startsWith('q='));
		const quality = weight === undefined ? 1 : Number(weight.slice(2));
		const language = LANGUAGES.find(
			(candidate) => tag === candidate || tag.startsWith(`${candidate}-`)
		);
		return language === undefined || !(quality > 0) ? [] : [{ language, quality, position }];
	});
	asked.sort((one, other) => other.quality - one.quality || one.position - other.position);
	return asked[0]?.language ?? DEFAULT_LANGUAGE;
}
