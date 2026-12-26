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

// The line of the bridge bot's help for the chat command, in each language: one address or
// several, and a Microsoft Teams chat with these people (#18, #375).
export const HELP_CHAT_LINES: Readonly<Record<Language, string>> = {
	de: '• chat <E-Mail> [<E-Mail> ...]: öffnet einen Microsoft-Teams-Chat mit diesen Personen',
	en: '• chat <email> [<email> ...]: opens a Microsoft Teams chat with these people',
	es: '• chat <correo> [<correo> ...]: abre un chat de Microsoft Teams con estas personas',
	fr: '• chat <email> [<email> ...] : ouvre une discussion Microsoft Teams avec ces personnes',
	it: '• chat <e-mail> [<e-mail> ...]: apre una chat di Microsoft Teams con queste persone',
	ru: '• chat <почта> [<почта> ...]: открывает чат Microsoft Teams с этими людьми',
	vi: '• chat <email> [<email> ...]: mở một cuộc trò chuyện Microsoft Teams với những người này'
};

// The line of the bridge bot's help for the add command, in each language: one address, and one of
// the person's groups bridged to Microsoft Teams (#436).
export const HELP_ADD_LINES: Readonly<Record<Language, string>> = {
	de: '• add <E-Mail>: fügt diese Person einer Ihrer mit Microsoft Teams verbundenen Gruppen hinzu',
	en: '• add <email>: adds this person to one of your groups bridged to Microsoft Teams',
	es: '• add <correo>: añade a esta persona a uno de sus grupos conectados a Microsoft Teams',
	fr: '• add <email> : ajoute cette personne à l’un de vos groupes reliés à Microsoft Teams',
	it: '• add <e-mail>: aggiunge questa persona a uno dei Suoi gruppi collegati a Microsoft Teams',
	ru: '• add <почта>: добавляет этого человека в одну из ваших групп, связанных с Microsoft Teams',
	vi: '• add <email>: thêm người này vào một trong các nhóm của bạn được kết nối với Microsoft Teams'
};

// The line that follows the sign-in URLs in each message of the bridge bot that gives some, in each
// language: what Microsoft asks at a sign-in URL, the account of the person's organization if they
// have one, otherwise a code sent to their address, which must receive mail, then the page where a
// partner organization asks to read their name and email address.
export const MICROSOFT_ASKS: Readonly<Record<Language, string>> = {
	de: 'Microsoft bittet Sie, sich mit dem Microsoft-Konto Ihrer Organisation anzumelden, falls Sie eines haben, und sendet Ihnen andernfalls einen Code per E-Mail: Ihre E-Mail-Adresse muss E-Mails empfangen können. Wenn Microsoft danach eine Seite anzeigt, auf der eine Partnerorganisation darum bittet, Ihren Namen und Ihre E-Mail-Adresse lesen zu dürfen, akzeptieren Sie sie.',
	en: 'Microsoft asks you to sign in with your organization’s Microsoft account if you have one, and otherwise sends a code to your email address, which must be able to receive mail. If Microsoft then shows a page where a partner organization asks to read your name and email address, accept it.',
	es: 'Microsoft le pide que inicie sesión con la cuenta de Microsoft de su organización, si tiene una, y, si no, le envía un código a su dirección de correo electrónico, que debe poder recibir correo. Si Microsoft muestra después una página en la que una organización asociada pide leer su nombre y su dirección de correo electrónico, acéptela.',
	fr: 'Microsoft vous demande de vous connecter avec le compte Microsoft de votre organisation si vous en avez un, et sinon vous envoie un code à votre adresse e-mail, qui doit pouvoir recevoir du courrier. Si Microsoft affiche ensuite une page où une organisation partenaire demande à lire votre nom et votre adresse e-mail, acceptez-la.',
	it: 'Microsoft Le chiede di accedere con l’account Microsoft della Sua organizzazione, se ne ha uno, altrimenti Le invia un codice al Suo indirizzo e-mail, che deve poter ricevere e-mail. Se poi Microsoft mostra una pagina in cui un’organizzazione partner chiede di leggere il Suo nome e il Suo indirizzo e-mail, la accetti.',
	ru: 'Microsoft попросит вас войти с учетной записью Microsoft вашей организации, если она у вас есть, а если нет, отправит код на ваш адрес электронной почты: на него должны приходить письма. Если затем Microsoft покажет страницу, на которой организация-партнер запрашивает разрешение на чтение вашего имени и адреса электронной почты, примите ее.',
	vi: 'Microsoft sẽ yêu cầu bạn đăng nhập bằng tài khoản Microsoft của tổ chức của bạn nếu bạn có, nếu không sẽ gửi một mã đến địa chỉ email của bạn, và địa chỉ này phải nhận được email. Nếu sau đó Microsoft hiển thị một trang trong đó tổ chức đối tác yêu cầu được đọc tên và địa chỉ email của bạn, vui lòng chấp nhận trang đó.'
};

// How the bridge bot's confirmation of a link starts, in each language, for the helpers that wait
// for it (#352).
export const LINK_CONFIRMATION_STARTS: Readonly<Record<Language, RegExp>> = {
	de: /^Verknüpfung mit /,
	en: /^Link established with /,
	es: /^Vinculación establecida con /,
	fr: /^Liaison établie/,
	it: /^Collegamento stabilito con /,
	ru: /^Связь с арендатором /,
	vi: /^Đã thiết lập liên kết với tenant /
};

// How the bridge bot's first message to a person starts in each language, and how its message of
// the tenants added to their entry does: the two it writes on its own, which no command asks for,
// so that the helpers that read its answers can tell them from an answer (#352).
export const FIRST_MESSAGE_STARTS: Readonly<Record<Language, RegExp>> = {
	de: /^Hallo, ich bin der Bridge-Bot/,
	en: /^Hello, I am the Teams bridge bot/,
	es: /^Hola, soy el bot del puente de Teams/,
	fr: /^Bonjour, je suis le bot de la passerelle Teams/,
	it: /^Salve, sono il bot del bridge Teams/,
	ru: /^Здравствуйте, я бот моста Teams/,
	vi: /^Xin chào, tôi là bot của cầu nối Teams/
};
export const TENANT_ADDED_STARTS: Readonly<Record<Language, RegExp>> = {
	de: /^Ihr Zugriff auf die Teams-Bridge hat sich geändert/,
	en: /^Your access to the Teams bridge has changed/,
	es: /^Su acceso al puente de Teams ha cambiado/,
	fr: /^Votre accès à la passerelle Teams a changé/,
	it: /^Il Suo accesso al bridge Teams è cambiato/,
	ru: /^Ваш доступ к мосту Teams изменился/,
	vi: /^Quyền truy cập của bạn vào cầu nối Teams đã thay đổi/
};

// How the two more messages that the bridge bot writes on its own start, in each language (#386): the
// one that gives the sign-in URL of tenants it told a person were being prepared, once the account
// is ready, and the one that tells a person who had a first message that the access to a tenant is
// being prepared. The second starts as the answer to a command that gives no URL for such a tenant
// does, so that it is told by its promise to write again.
export const READY_SIGN_IN_URLS_STARTS: Readonly<Record<Language, RegExp>> = {
	de: /^Ihr Zugriff auf (den|die) folgenden Mandanten steht bereit/,
	en: /^Your access to the following tenants? is ready/,
	es: /^Su acceso a(l| los) siguientes? inquilinos? está listo/,
	fr: /^Votre accès aux? tenants? suivants? est prêt/,
	it: /^Il Suo accesso a(l|i) tenant seguent[ei] è pronto/,
	ru: /^Ваш доступ к следующ(ему|им) арендатор(у|ам) готов/,
	vi: /^Quyền truy cập của bạn vào (các )?tenant sau đã sẵn sàng/
};
export const TENANTS_BEING_PREPARED_STARTS: Readonly<Record<Language, RegExp>> = {
	de: /^Ihr Zugriff auf (den|die) Mandanten .+ wird vorbereitet: Sobald /,
	en: /^Your access to the tenants? .+ is being prepared: I will write to you again/,
	es: /^Su acceso a(l| los) inquilinos? .+ se está preparando: le escribiré de nuevo/,
	fr: /^Votre accès aux? tenants? .+ est en cours de préparation : je vous écrirai de nouveau/,
	it: /^Il Suo accesso a(l|i) tenant .+ è in preparazione: Le scriverò di nuovo/,
	ru: /^Ваш доступ к арендатор(у|ам) .+ подготавливается: как только /,
	vi: /^Quyền truy cập của bạn vào (các )?tenant .+ đang được chuẩn bị: ngay khi /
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
