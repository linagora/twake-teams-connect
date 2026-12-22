import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { COMMAND_NAMES } from '../src/notices.js';
import { LANGUAGES, type Language } from './harness/languages.js';

// What the tuple of the help cannot say: it fixes how many lines a language writes, and not that
// each line names its command, as it is typed, in the order of the commands (#352).
describe('the help of the bridge bot', () => {
	it.each(LANGUAGES)('names the commands in %s as they are typed, in their order', (language) => {
		const [, ...commandLines] = CATALOGUES[language].bot.help;

		expect(commandLines.map((line) => /^• ([a-z]+)/u.exec(line)?.[1])).toEqual([...COMMAND_NAMES]);
	});

	it.each(LANGUAGES)('sends a person to the help command by its name in %s', (language) => {
		expect(CATALOGUES[language].bot.unknownCommand).toContain('help');
	});
});

// The quotation marks a language puts around a command, so that it is not read as a word; French
// writes it bare (docs/languages.md).
const COMMAND_QUOTES: Readonly<Record<Language, readonly [string, string]>> = {
	de: ['„', '“'],
	en: ['“', '”'],
	es: ['«', '»'],
	fr: ['', ''],
	it: ['«', '»'],
	ru: ['«', '»'],
	vi: ['“', '”']
};

function quoteCommand(language: Language, command: string): string {
	const [open, close] = COMMAND_QUOTES[language];
	return `${open}${command}${close}`;
}

// What stands for the address in the chat command, as the language writes the help's line.
const EMAIL_PLACEHOLDERS: Readonly<Record<Language, string>> = {
	de: '<E-Mail>',
	en: '<email>',
	es: '<correo>',
	fr: '<email>',
	it: '<e-mail>',
	ru: '<почта>',
	vi: '<email>'
};

// A text that sends a person to a command gives its name as they type it, whatever the language:
// the commands keep their names, and only the words around them change (#352).
describe('the texts of the bridge bot that name a command', () => {
	it.each(LANGUAGES)('name it as it is typed, in %s', (language) => {
		const { linking, chats, messages, unencryptedDirectChat } = CATALOGUES[language].bot;
		const chat = `chat ${EMAIL_PLACEHOLDERS[language]}`;
		const named: readonly (readonly [string, string])[] = [
			[unencryptedDirectChat, 'help'],
			[linking.firstSignInUrls.introduction, 'unlink'],
			[linking.firstSignInUrls.validity.one, 'help'],
			[linking.firstSignInUrls.validity.several, 'help'],
			[linking.allLinked, 'status'],
			[linking.linkStatus.broken('Contoso', 'guest'), 'link'],
			[chats.usage, chat],
			[chats.linkBroken('ada@example.org', 'Contoso'), 'link'],
			[chats.ghostInviteDeclined, chat],
			[messages.linkBroken, 'link']
		];

		for (const [text, command] of named) {
			expect(text, text).toContain(quoteCommand(language, command));
		}
	});
});
