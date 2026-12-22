import { expect } from 'vitest';

import { LANGUAGES, type Language } from '../../src/i18n/languages.js';
import type { Page } from './browser.js';

// The languages of the pages are the code's, so that a language added there fails the type check
// of every table of the tests, which are typed by it, until the table has its row.
export { LANGUAGES, type Language };

// A browser of each language, which asks for it with a regional variant and names a second language
// after it: only the rule of the variant can give the page the first one.
const BROWSERS: Readonly<Record<Language, string>> = {
	de: 'de-AT,en;q=0.5',
	en: 'en-GB,es;q=0.5',
	es: 'es-MX,en;q=0.4',
	fr: 'fr-CA,en;q=0.5',
	it: 'it-CH,en;q=0.5',
	ru: 'ru-RU,en;q=0.5',
	vi: 'vi-VN,en;q=0.5'
};

// What a browser asks for in its Accept-Language header, and the language of the page it gets:
// each language, then the weights deciding, a language refused with a weight of 0 not served, and
// a header that names none of the seven, or only a wildcard, getting French.
export const LANGUAGE_CHOICES: readonly (readonly [string, Language])[] = [
	...LANGUAGES.map((language) => [BROWSERS[language], language] as const),
	['ja;q=0.9,es;q=0.6,fr;q=0.3', 'es'],
	['fr;q=0.4,ru;q=0.8,en;q=0.1', 'ru'],
	['de;q=0,en;q=0.5', 'en'],
	['pt-BR,pt;q=0.9,ja;q=0.5', 'fr'],
	['*', 'fr']
];

// The title of the page of a sign-in URL that the bridge does not know, in each language.
export const UNKNOWN_SIGN_IN_URL_TITLES: Readonly<Record<Language, string>> = {
	de: 'Unbekannte Anmelde-URL',
	en: 'Unknown sign-in URL',
	es: 'Dirección de inicio de sesión desconocida',
	fr: 'Adresse de connexion inconnue',
	it: 'Indirizzo di accesso sconosciuto',
	ru: 'Неизвестный адрес для входа',
	vi: 'Địa chỉ đăng nhập không xác định'
};

// What the bridge bot answers to a command it does not know, in each language, with the command
// between the language's quotation marks but in French (#352).
export const UNKNOWN_COMMAND_ANSWERS: Readonly<Record<Language, string>> = {
	de: 'Unbekannter Befehl. Senden Sie „help“, um die Befehle zu sehen.',
	en: 'Unknown command. Send “help” to see the commands.',
	es: 'Comando desconocido. Envíe «help» para ver los comandos.',
	fr: 'Commande inconnue. Envoyez help pour voir les commandes.',
	it: 'Comando sconosciuto. Invii «help» per vedere i comandi.',
	ru: 'Неизвестная команда. Отправьте «help», чтобы увидеть команды.',
	vi: 'Lệnh không xác định. Vui lòng gửi “help” để xem các lệnh.'
};

// What a page says of its language and of the readers it may not be given to: the language in its
// document, for a screen reader, and in its Content-Language header, for the browser, and a cache
// that held it would have to ask for the reader's Accept-Language first.
export function expectPageInLanguage(page: Page, language: Language, acceptLanguage: string): void {
	expect(
		{
			document: /<html lang="([^"]+)"/.exec(page.html)?.[1] ?? null,
			header: page.headers.get('content-language'),
			varies: (page.headers.get('vary') ?? '')
				.split(',')
				.map((header) => header.trim().toLowerCase())
				.filter((header) => header !== ''),
			cacheControl: page.headers.get('cache-control')
		},
		acceptLanguage
	).toEqual({
		document: language,
		header: language,
		varies: ['accept-language'],
		cacheControl: 'no-store'
	});
}
