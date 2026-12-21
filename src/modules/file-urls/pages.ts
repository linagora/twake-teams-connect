import { CATALOGUES } from '../../i18n/catalogue.js';
import type { Language } from '../../i18n/languages.js';
import { makePage, type Page } from '../../infra/pages.js';

// The pages a reader of a file URL sees, in the reader's language alone, since a reader may belong
// to any tenant. One page answers every URL that serves nothing, so that it does not tell whether
// the URL existed.
export function describeNoFile(language: Language): Page {
	return makePage(language, 404, CATALOGUES[language].fileUrl.noFile);
}

export function describeFileUnavailable(language: Language): Page {
	return makePage(language, 503, CATALOGUES[language].fileUrl.unavailable);
}
