import type { Language } from '../../src/i18n/languages.js';
import { normalizePageSpaces } from '../../src/i18n/typography.js';
import { escapeHtml } from '../../src/infra/html.js';

// A text of the catalogue as the page of its language writes it: escaped, with the spaces that the
// language's pages set. A page holds no other form of it, so that a test that looks for the text, or
// asserts that a page does not hold it, names the language whose page it reads.
export function makePageText(language: Language, text: string): string {
	return normalizePageSpaces(language, escapeHtml(text));
}
