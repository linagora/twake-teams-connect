import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { MOST_SHOWN_NAME_CHARACTERS } from '../src/infra/shown-name.js';
import { makeTenantOf } from '../src/platform/connections/tenants.js';

// The name of a tenant that the platform keeps, which Microsoft gives as the tenant's display name
// and the bridge writes in its notices, a line for each tenant beside its sign-in URL: it is one
// line of text that shows what it says, and stops at a length.

const TENANT_ID = '8f4d2c1e-5b6a-4c3d-9e7f-1a2b3c4d5e6f';

const makeNamed = (displayName: string | null): ReturnType<typeof makeTenantOf> =>
	makeTenantOf({ id: TENANT_ID, displayName, verifiedDomains: ['contoso.test'] });

describe("the name of a tenant that Microsoft's organization gives the platform", () => {
	it.each([
		['a name that holds a line break', 'Contoso\nSarl', 'Contoso Sarl'],
		['a name that holds a carriage return and a line feed', 'Contoso\r\n\r\nSarl', 'Contoso Sarl'],
		['a name that holds a tab', 'Contoso\tSarl', 'Contoso Sarl'],
		['a name that holds a next line', 'Contoso\u0085Sarl', 'Contoso Sarl'],
		[
			'a name that holds a line and a paragraph separator',
			'Contoso\u2028Sarl\u2029',
			'Contoso Sarl'
		],
		['a name that holds a no-break space', 'Contoso\u00a0Sarl', 'Contoso Sarl'],
		['a name with spaces around and inside', '  Contoso   Sarl  ', 'Contoso Sarl'],
		['a name that holds a control character', 'Contoso\u0007Sarl\u0000', 'Contoso Sarl'],
		['a name that holds direction marks', 'Con\u202Etoso\u2066 Sarl\u2069\u200F', 'Contoso Sarl'],
		['a name that holds zero-width characters', 'Con\u200Btoso\uFEFF\u2060 Sarl', 'Contoso Sarl'],
		['a name that holds half of a surrogate pair', 'Conto\uD800so', 'Conto\uFFFDso']
	])('keeps %s as one line of what shows', (_description, displayName, expected) => {
		expect(makeNamed(displayName)?.name).toBe(expected);
	});

	it('keeps a name that is already one line as it is, accents, quotes and signs included', () => {
		const name = 'Établissements Müller & Fils (Genève) L’Équipe d’Été 日本語 😀';

		expect(makeNamed(name)?.name).toBe(name);
	});

	it('keeps the joiners that a script or an emoji needs, and drops the tag characters that show nothing', () => {
		const persian = 'شرکت\u200Cها';
		const family = '👨\u200D👩\u200D👧';

		expect(makeNamed(persian)?.name).toBe(persian);
		expect(makeNamed(family)?.name).toBe(family);
		expect(makeNamed(`Con${String.fromCodePoint(0xe0041, 0xe007f)}toso`)?.name).toBe('Contoso');
	});

	it('makes no tenant of a name that is nothing but what is not shown', () => {
		for (const displayName of [null, '', '   ', '\n\t\u2028', '\u200B\u202E']) {
			expect([displayName, makeNamed(displayName)]).toEqual([displayName, null]);
		}
	});

	it('stops a long name at the most characters, never inside a character nor on a space', () => {
		const long = makeNamed('a'.repeat(MOST_SHOWN_NAME_CHARACTERS + 100));
		const onASpace = makeNamed(`${'a'.repeat(MOST_SHOWN_NAME_CHARACTERS - 1)} ${'b'.repeat(20)}`);
		const emoji = makeNamed('😀'.repeat(MOST_SHOWN_NAME_CHARACTERS + 10));

		expect(long?.name).toBe('a'.repeat(MOST_SHOWN_NAME_CHARACTERS));
		expect(onASpace?.name).toBe('a'.repeat(MOST_SHOWN_NAME_CHARACTERS - 1));
		expect([...(emoji?.name ?? '')]).toHaveLength(MOST_SHOWN_NAME_CHARACTERS);
		expect(emoji?.name.isWellFormed()).toBe(true);
	});

	it('does not let a name write a line of its own beside the sign-in URLs that a notice gives', () => {
		const tenant = makeNamed('Contoso\n• Fabrikam: https://sign-in.example.test/signin/forged\n');

		const line = CATALOGUES.en.bot.linking.signInLine(
			tenant?.name ?? '',
			'https://platform.example.test/bridges/abc/signin/token'
		);

		expect(line.split(/[\n\r\u2028\u2029]/u)).toHaveLength(1);
		expect(line.startsWith('• Contoso • Fabrikam: ')).toBe(true);
	});
});
