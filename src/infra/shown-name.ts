// The most characters of a name that is shown. Microsoft documents no maximum for a tenant's name, a
// chat's or a file's, and 256 for a user's, which this follows (Graph, `organization` and `user`
// resource types, read 2026-12-31).
export const MOST_SHOWN_NAME_CHARACTERS = 256;

// A name that somebody outside the bridge chose, as one line of what shows. The bridge writes such
// names in rooms and in its notices, among words of its own: a name that breaks the line, or that
// holds characters which show nothing or reorder what is shown, would read as something it is not.
// Whitespace and control characters, the line and paragraph separators included, become one space;
// the format characters (Unicode category Cf), among them the direction marks, the zero-width
// characters and the tag characters, are dropped, but the joiners that scripts and emoji need; and
// the name stops at the most characters, never inside one. Empty for a name that shows nothing.
export function makeShownName(name: string): string {
	const shown = name
		.toWellFormed()
		.replace(/(?![\u200C\u200D])\p{Cf}/gu, '')
		.replace(/[\p{Cc}\p{Zs}\p{Zl}\p{Zp}]+/gu, ' ')
		.trim();
	return [...shown].slice(0, MOST_SHOWN_NAME_CHARACTERS).join('').trim();
}
