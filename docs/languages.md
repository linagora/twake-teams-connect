# The languages of the pages

The pages that a person reads in a browser come in the seven languages of Twake's front ends: German (`de`), English (`en`), Spanish (`es`), French (`fr`), Italian (`it`), Russian (`ru`) and Vietnamese (`vi`). The decision is in [docs/decisions.md](decisions.md), 2026-12-21 (#351). The texts of German, Spanish, Italian, Russian and Vietnamese were written by agents and re-read by other agents: **no native speaker has read them**, and corrections follow what users report.

## Which pages, in which languages

| Surface | Served by | Languages | Notes |
| ------- | --------- | --------- | ----- |
| The page of a connection URL, the page that ends the connection, and each failure of a connection | the platform | the seven | the steps name the Microsoft Entra admin center's pages in the language, then in English in brackets (in English alone in Vietnamese) |
| The sign-in URL's pages and the sign-in callback's | the bridge | the seven | French only before #351 |
| The two pages of a file URL, for a URL that serves nothing and for a homeserver that fails | the bridge | the seven | one language on each page, the reader's, where there were French then English |
| The platform's answers for a callback of no bridge and for a bridge that does not run | the platform | the seven | French only before #351 |
| A bridge's page that the platform forwards | the bridge | the seven | the platform forwards the reader's `Accept-Language` and the bridge's answer |
| The CSV files of the statements that Twake Pro and the Twake dashboard hand over (#333) | the platform | the seven | the call's `language` names it, French by default, since no browser reads them; a month is `YYYY-MM` and a number digits alone in every language |
| What the bridge bot writes in Twake Chat (#352): its help and its answers, the sign-in URLs and the notices about links, chats and messages, and the topic and the notices of each portal room | the bridge | the seven | what speaks to one person is in the person's language, which the organization's Twake Chat server keeps, and in the bridge's when the person chose none of the seven or none was ever named for them. What speaks to a whole room, which its members may each read in another language, is in the bridge's: the topic, the opening notice, the notices that a room got encrypted, that an invitation was revoked, that the bridge is removed and that the room is closed (#17), the pointer to a guest account's room, and what a Teams message could not bring. The bridge's language is the `BRIDGE_LANGUAGE` setting its admin chooses, or, on the platform, the `language` that a platform admin gives when they create the bridge and changes with `set-language`, French by default. The commands keep their English names in every language |
| The file details, which follow a file's name in a Teams message that gives a file from Twake Chat (#352) | the bridge | the seven | the bridge's language, since the Teams users of the chat read them, whichever language the person who sent the file reads: the file's size, when the event gives one, and the day its URL expires, in Paris time |
| The text that a poll of Twake Chat reads as in Teams (#120) | the bridge | the seven | the bridge's language, as the file details: the word before the question, and the line after the answers that says how to give one |
| The Teams app: its descriptions, its tab's name and the texts of the activity notifications of Teams colleagues (#508) | Teams, from the app's package | English and French | not in the seven: the languages that the maintainer chose for the app (docs/decisions.md, 2026-12-26). Teams shows a person the texts of their language in Teams, and the English ones for any language but French. The notification service gives a type and a name, and writes no sentence. The texts of the activity notifications are in `src/notification-service/product/activity-types.ts`, the descriptions of the Teams Store's app in `src/notification-service/teams-store-description.ts` (#499), the others in `src/notification-service/teams-app-package.ts` |
| The agreement that an organization accepts before its first tenant connects (#578) | the platform, on Twake Pro's page | French and English | not in the seven: its text is a contract's, which a lawyer reads in each language; Twake Pro shows the English one to a person who does not read French, and says so in their language |
| The console | the platform | French and English | its own `twake-i18n` catalogues |

## How the language is chosen

One function, `pickLanguage` in `src/i18n/languages.ts`, reads the browser's `Accept-Language` header, and `readLanguage(request)` in `src/infra/pages.ts` is its only caller on a request.

- The browser's preferred language among the seven wins: the header lists language tags with weights (RFC 9110, section 12.5.4), the highest weight first, the first of equal weights first.
- A regional variant gets its language: `fr-CA` is French, `de-AT` German, `es-MX` Spanish.
- A language with a weight of 0 is one the browser refuses: `de;q=0,en;q=0.5` is English.
- A wildcard names no language, and Node's `fetch` sends one by default: `*` is French.
- French is the language when the header names none of the seven, or is absent.
- The statements' files read no header: the call's `language` parameter names the language, one of the seven, French by default, and any other value is refused (`parseStatementLanguage` in `src/platform/applications/statement-csv.ts`).
- The bridge bot reads no header either. The bridge has a language, the `BRIDGE_LANGUAGE` setting of the bridge, one of the seven, French by default, and the bridge refuses to start on any other value (`Config.bridgeLanguage` in `src/config.ts`): the topic of each portal room is written in it, and so is what the bot says, unless it writes to a person in their own language (next point), and the file details of a Teams message. It is not named `LANGUAGE`, which a shell's environment may hold as a list for gettext (`en_US:en`). On the platform, the bridge's row holds the language, which a platform admin gives when they create the bridge and changes with `set-language`, and the platform gives it to the bridge as `BRIDGE_LANGUAGE`, whatever its own `BRIDGE_` variables say (`makeBridgeSettings` in `src/platform/bridges/settings.ts`).
- The bridge bot writes to a person in their own language where the bridge is asked to look for it (`PERSON_LANGUAGES_FROM_TWAKE_CHAT`, off by default, which the platform turns on for the bridges it runs, whatever its own `BRIDGE_` variables say, in `makeBridgeSettings`): the language that the person chose in the common settings of Twake Workplace and that the organization's Twake Chat server answers for them, a tag such as `fr` or `fr-CA` read as one of the seven (`findLanguage` in `src/i18n/languages.ts`, which `pickLanguage` uses too). The server answers only where its common settings are on, which its homeserver's well-known says (`app.twake.chat.common_settings.enabled`): the bridge asks nobody where they are off. A person for whom it names one of none of the seven is written to in the bridge's language. When the server does not answer, names none or is not asked, a person is written to in the language it last named for them, which the bridge keeps (`person_languages`) for a person its allowlist names, and in the bridge's language when it never did. The bridge forgets what it kept for a person when it starts with an allowlist that no longer names them, as it ends their links, and keeps nothing for a person it never named, whom it still writes to in the language the server answers. What speaks to a whole room, such as a portal room's topic, is the bridge's language, since a room's members may each read another. The bridge writes a notice when it sends it, in the language it has for the person then, so that a person who changes their language reads the next notice in the new one, and a notice that waited while the bridge's language changed goes out in the new one. A room keeps the topic it was made with, since a change of the bridge's language writes nothing in the rooms it made before.

Each page names its language for the browser and for a screen reader, in `<html lang>` and in `Content-Language`, and sends `Vary: Accept-Language`, with `Cache-Control: no-store`: no cache gives a page to a reader of another language. Both servers get the headers from `makeLanguageHeaders` in `src/infra/pages.ts`.

## Dates, sizes, lists and counts

A text never calls `Intl` itself. `FORMATS` in `src/i18n/formats.ts` holds the one way each language writes them, and a text that holds one takes the language's `Formats` as its last parameter.

| `Formats` | What it writes | `fr` | `en` | `de` |
| --------- | -------------- | ---- | ---- | ---- |
| `date` | a day and an hour, in UTC | 28 décembre 2026 à 19:24 UTC, 1er janvier 2027 à 19:24 UTC | December 28, 2026 at 7:24 PM UTC | 28. Dezember 2026 um 19:24 UTC |
| `day` | a day with no year, in Paris time | 19 décembre, 1er janvier | December 19 | 19. Dezember |
| `size` | a size in the largest unit it reaches once rounded | 12,3 ko, 1 Mo | 12.3 kB, 1 MB | 12,3 kB, 1 MB |
| `list` | items joined with the language's "and" | A, B et C | A, B, and C | A, B und C |
| `count` | a whole number | 1 234 567 | 1,234,567 | 1.234.567 |
| `plural` | the form of a noun for a count | one, many, other | one, other | one, other |

| `Formats` | `es` | `it` | `ru` | `vi` |
| --------- | ---- | ---- | ---- | ---- |
| `date` | 28 de diciembre de 2026 a las 19:24 UTC | 28 dicembre 2026 alle ore 19:24 UTC | 28 декабря 2026 г. в 19:24 UTC | lúc 19:24 28 tháng 12, 2026 UTC |
| `day` | 19 de diciembre | 19 dicembre | 19 декабря | 19 tháng 12 |
| `size` | 12,3 kB, 1 MB | 12,3 kB, 1 MB | 12,3 кБ, 1 МБ | 12,3 kB, 1 MB |
| `list` | A, B y C | A, B e C | A, B и C | A, B và C |
| `count` | 1.234.567 | 1.234.567 | 1 234 567 | 1.234.567 |
| `plural` | one, many, other | one, many, other | one, few, many, other | other |

The outputs are those of Node 24's `Intl` (ICU 78, CLDR 48), read on 2026-12-21. Spanish and Italian group the digits of a number from five digits (1234 and 12.345), and the plural categories are those of CLDR, `many` included for French, Spanish and Italian, which it gives to the millions. A text that needs a plural gives the forms its language has, `formats.plural(count, { one: …, other: … })`, and a form the language lacks falls back to `other`. A text whose articles and pronouns change with the number, as the offer of one sign-in URL and of several, is two whole texts, which the code or the text chooses between by counting (`OneOrSeveral` in `src/i18n/catalogue.ts`, or a test of the count in the text), and a language that has one form for both says it twice. The pages use `date`, the bridge bot's notices use `list`, `count` and `plural`, and the file details of a Teams message use `size` and `day`. Only French writes the first of a month otherwise than as a number, `1er`: the other languages' own `date` and `day` are Intl's.

## The catalogue

- `src/i18n/catalogue.ts` holds the shape of a catalogue, `Catalogue`, once, and `CATALOGUES`, which gives the catalogue of each language. `src/i18n/catalogues/<language>.ts` holds the texts of one language, as a plain typed object.
- A text is a string, or a function with the values it holds as parameters and the language's `Formats` last. A list of a fixed length is a tuple, so that a language with one step fewer or more does not compile.
- A language that lacks a text another has fails the type check (TypeScript names the property that is missing), and a language that has one more fails it too (TypeScript names the property it does not know): `npm run check` fails. The same goes for a language missing from `CATALOGUES` or from `FORMATS`.
- The code never imports a language's file: it reads `CATALOGUES[language]`.
- The status of a page, and the address its link goes back to, stay in the code: they do not depend on the language.

### How to add a text

1. Add the text to the right section of `Catalogue` in `src/i18n/catalogue.ts`, typed: a `string`, or a function whose last parameter is `formats: Formats` when it holds a date, a size, a list or a count. A text that a later ticket adds starts a new section of `Catalogue`, as #352 does for the bridge bot's messages (about fifty texts, with counts, lists and dates).
2. The type check names the seven files that lack it. Write it in French first, which is the register of the bridge bot, then in the six others, with the words of the table below.
3. Read the text where the page is built, as `CATALOGUES[language].<section>.<text>`, with `FORMATS[language]` passed to a text that takes the formats.
4. A format that no text has needed yet is added to `Formats` and to `makeFormats` once, for the seven languages, never in a text, as `day` was for the file details of a Teams message.
5. A new kind of notice of the bridge bot fails the type check of `test/i18n-bot-texts.test.ts` until it has samples there: the values its text must show, and the commands it names. The test renders them in the seven languages and fails a text that lacks a value, leaves a hole, or reads as another language's.

### How to add a language

1. Add its code to `LANGUAGES` in `src/i18n/languages.ts`: `CATALOGUES`, `FORMATS` and the tables of the tests, which are typed by the languages, fail the type check until they have an entry.
2. Write its catalogue in `src/i18n/catalogues/<language>.ts`, with the words of the table below, and read the Microsoft Entra admin center's names in its Learn pages ([the research note](research/2026-12-21-entra-labels-in-seven-languages.md)).
3. Have a reviewer that did not write it compare each text with the French and the English for the meaning, the register and the terms.
4. Add the language to the tables of this page and of [architecture.md](architecture.md).

## The words

The texts of each language use these words for the recurring terms. The French and English are those of [GLOSSARY.md](../GLOSSARY.md); a name of Microsoft's is the one Microsoft gives in its documentation in the language ([the research note](research/2026-12-21-entra-labels-in-seven-languages.md)).

| Term | `fr` | `en` | `de` | `es` |
| ---- | ---- | ---- | ---- | ---- |
| bridge | passerelle | bridge | Bridge | puente |
| bridge bot | bot de la passerelle | bridge bot | Bridge-Bot | bot del puente |
| tenant | tenant | tenant | Mandant | inquilino |
| home tenant | tenant d’accueil | home tenant | Heimatmandant | inquilino de origen |
| partner tenant | tenant partenaire | partner tenant | Partnermandant | inquilino asociado |
| allowlist | liste d’autorisation | allowlist | Zulassungsliste | lista de permitidos |
| link | liaison | link | Verknüpfung | vinculación |
| guest account | compte invité | guest account | Gastkonto | cuenta de invitado |
| licensed account | compte sous licence | licensed account | lizenziertes Konto | cuenta con licencia |
| connection URL | URL de connexion | connection URL | Verbindungs-URL | URL de conexión |
| sign-in URL | adresse de connexion | sign-in URL | Anmelde-URL | dirección de inicio de sesión |
| tenant admin | administrateur du tenant | tenant admin | Administrator des Mandanten | administrador del inquilino |
| organization admin | administrateur de l’organisation | organization admin | Administrator der Organisation | administrador de la organización |
| email address (written in full where a text means one, since an address is also a URL) | adresse e-mail | email address | E-Mail-Adresse | dirección de correo electrónico |
| application (the LINAGORA app in the tenant) | application | application | Anwendung | aplicación |
| billed internal user | collaborateur facturé | billed internal user | abgerechneter interner Benutzer | usuario interno facturado |
| month before | mois précédent | month before | Vormonat | mes anterior |
| directory (Twake Workplace's) | annuaire | directory | Verzeichnis | directorio |
| organization ID | identifiant de l’organisation | organization ID | Kennung der Organisation | identificador de la organización |
| Matrix account | compte Matrix | Matrix account | Matrix-Konto | cuenta de Matrix |
| domain | domaine | domain | Domäne | dominio |
| portal room | salon | room | Raum | sala |
| Teams chat | discussion Teams | Teams chat | Teams-Chat | chat de Teams |
| group (a group chat of Teams, as an internal user sees it in Twake Chat) | groupe | group | Gruppe | grupo |
| command (the bridge bot's) | commande | command | Befehl | comando |
| end-to-end encryption | chiffrement de bout en bout | end-to-end encryption | Ende-zu-Ende-Verschlüsselung | cifrado de extremo a extremo |
| access being prepared (a tenant's, for a person) | accès en cours de préparation | access being prepared | Zugriff wird vorbereitet | acceso que se está preparando |
| access ready | accès prêt | access ready | Zugriff steht bereit | acceso listo |

| Term | `it` | `ru` | `vi` |
| ---- | ---- | ---- | ---- |
| bridge | bridge | мост | cầu nối |
| bridge bot | bot del bridge | бот моста | bot của cầu nối |
| tenant | tenant | арендатор | tenant |
| home tenant | tenant di origine | домашний арендатор | tenant gốc |
| partner tenant | tenant partner | арендатор-партнер | tenant đối tác |
| allowlist | elenco di elementi consentiti | список разрешений | danh sách cho phép |
| link | collegamento | связь | liên kết |
| guest account | account guest | гостевая учетная запись | tài khoản khách |
| licensed account | account con licenza | учетная запись с лицензией | tài khoản có giấy phép |
| connection URL | URL di connessione | URL-адрес подключения | URL kết nối |
| sign-in URL | indirizzo di accesso | адрес для входа | địa chỉ đăng nhập |
| tenant admin | amministratore del tenant | администратор арендатора | quản trị viên tenant |
| organization admin | amministratore dell’organizzazione | администратор организации | quản trị viên tổ chức |
| email address | indirizzo e-mail | адрес электронной почты | địa chỉ email |
| application | applicazione | приложение | ứng dụng |
| billed internal user | utente interno fatturato | внутренний пользователь, включенный в счет | người dùng nội bộ được tính phí |
| month before | mese precedente | предыдущий месяц | tháng trước |
| directory | directory | каталог | thư mục |
| organization ID | identificatore dell’organizzazione | идентификатор организации | mã định danh của tổ chức |
| Matrix account | account Matrix | учетная запись Matrix | tài khoản Matrix |
| domain | dominio | домен | tên miền |
| portal room | stanza | комната | phòng |
| Teams chat | chat di Teams | чат Teams | cuộc trò chuyện Teams |
| group | gruppo | группа | nhóm |
| command | comando | команда | lệnh |
| end-to-end encryption | crittografia end-to-end | сквозное шифрование | mã hóa đầu cuối |
| access being prepared | accesso in preparazione | доступ подготавливается | quyền truy cập đang được chuẩn bị |
| access ready | accesso pronto | доступ готов | quyền truy cập sẵn sàng |

Product names stay as they are in every language: Twake Chat, Microsoft Teams, Microsoft 365, Microsoft Entra, LINAGORA, and the names of the app and of the script, which `src/i18n/names.ts` holds.

## The register

- German addresses the reader as Sie, Spanish as usted, Italian as Lei (`Le` and `Suo` written with a capital, the steps in the infinitive as Microsoft's Italian pages give theirs), Russian as вы.
- Vietnamese has no formal and informal pair of pronouns: the reader is `bạn`, each request starts with `vui lòng`, and the steps use the verbs of an instruction, which is the register of Microsoft's own Vietnamese.
- Russian writes `е` for `ё`, as Microsoft's pages do.
- A tenant's name sits after a word that names what it is ("Your Teams account in Contoso", "Ihr Teams-Konto bei Contoso", "Ваша учетная запись Teams в арендаторе Contoso"), so that no article, case or agreement depends on the name.
- Where a text asks the reader to send the bridge bot's command `link`, the new languages write it between the language's quotation marks, so that it is not read as a word. The French keeps its existing text, which writes it bare.
- In the usage of a command, the placeholder of a value is the table's word for it, shortened to the part that names it: `<email>` for an email address (`<E-Mail>` in German, `<correo>` in Spanish, `<e-mail>` in Italian, `<почта>` in Russian) and `<tenant>` for a tenant (`<Mandant>`, `<inquilino>`, `<арендатор>`).
- The steps of the connection give the label of the Microsoft Entra admin center's page in the language, then the English label in brackets, as the French text did: an admin may run the center in English. Vietnamese gives the English label alone, since the Vietnamese pages of learn.microsoft.com are in English ([the research note](research/2026-12-21-entra-labels-in-seven-languages.md)).
- Where the French and the English texts of a failure differ, the new languages follow the French message, which says more (what a used URL means for a tenant, what a step that expired lets the admin do), and the English title of "Microsoft does not answer", which says what the message says.
