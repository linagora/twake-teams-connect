import { LANGUAGES, type Language } from '../../src/i18n/languages.js';

// The languages of the pages are the code's, so that a language added there fails the type check
// of every table of the tests, which are typed by it, until the table has its row.
export { LANGUAGES, type Language };
