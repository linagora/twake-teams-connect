import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { COMMAND_NAMES } from '../src/notices.js';
import { LANGUAGES } from './harness/languages.js';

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
