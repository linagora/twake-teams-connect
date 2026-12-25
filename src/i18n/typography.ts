import type { Language } from './languages.js';

const NO_BREAK_SPACE = '\u00A0';

// A tag, or a stylesheet whole: what a page's text is read around. The pages escape every value they put
// in an attribute, so that no '>' but a tag's own closes a tag.
const MARKUP = /(<style[^>]*>[\s\S]*?<\/style>|<[^>]*>)/u;

// French keeps a no-break space before ':', ';', '?' and '!' and inside « and », so that a line never
// breaks between a word and its sign. The texts of the catalogue hold the plain space an editor types.
const FRENCH_SPACES: ReadonlyArray<readonly [RegExp, string]> = [
	[/ (?=[:;?!])/gu, NO_BREAK_SPACE],
	[/(?<=«) /gu, NO_BREAK_SPACE],
	[/ (?=»)/gu, NO_BREAK_SPACE]
];

// The one rule of a page's spaces by the language of its reader, set once on the whole document where it
// is made, rather than in each text of each page: it touches the text of the page, and neither a tag, an
// attribute nor the stylesheet.
export function normalizePageSpaces(language: Language, html: string): string {
	if (language !== 'fr') return html;
	return html
		.split(MARKUP)
		.map((part, position) =>
			// The odd parts are the markup the split kept between the texts.
			position % 2 === 1
				? part
				: FRENCH_SPACES.reduce((text, [pattern, space]) => text.replace(pattern, space), part)
		)
		.join('');
}
