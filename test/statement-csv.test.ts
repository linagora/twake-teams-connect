import { describe, expect, it } from 'vitest';

import { CATALOGUES } from '../src/i18n/catalogue.js';
import { LANGUAGES } from '../src/i18n/languages.js';
import type { StatementView } from '../src/platform/applications/statement-answers.js';
import {
	makeMonthStatementsFile,
	makeOrganizationStatementFile,
	parseStatementLanguage
} from '../src/platform/applications/statement-csv.js';
import type { MonthStatementsData } from '../src/platform/console/statement-reads.js';

const BYTE_ORDER_MARK = '\uFEFF';

function makeStatement(overrides: Partial<StatementView> = {}): StatementView {
	return {
		month: '2026-12',
		isOver: true,
		organization: { id: 'acme', domain: 'acme.example.com' },
		directory: 'available',
		billedInternalUsers: 3,
		previous: { month: '2026-11', billedInternalUsers: 3 },
		people: [
			{ matrixUserId: '@adam:acme.example.com', displayName: 'Adam Admin', hasJoined: false },
			{ matrixUserId: '@leaver:acme.example.com', displayName: null, hasJoined: false },
			{ matrixUserId: '@mia:acme.example.com', displayName: 'Mia Member', hasJoined: true }
		],
		left: [{ matrixUserId: '@dana:acme.example.com', displayName: 'Dana Disabled' }],
		...overrides
	};
}

function makeMonthPage(overrides: Partial<MonthStatementsData> = {}): MonthStatementsData {
	return {
		month: '2026-12',
		isOver: true,
		previousMonth: '2026-11',
		controlPlane: 'available',
		organizations: [
			{
				id: 'acme',
				domain: 'acme.example.com',
				billedInternalUsers: 3,
				previousBilledInternalUsers: 3,
				joined: 1,
				left: 1
			},
			{
				id: 'soylent',
				domain: null,
				billedInternalUsers: 0,
				previousBilledInternalUsers: 2,
				joined: 0,
				left: 2
			}
		],
		...overrides
	};
}

// A row is made of cells and ends with the line break the spreadsheets of every system read.
function makeLines(...rows: readonly string[]): string {
	return rows.map((row) => `${row}\r\n`).join('');
}

// The rows of a file between its summary and its table, which a person's name is written in.
function makeNamedStatement(displayName: string): string {
	return makeOrganizationStatementFile(
		makeStatement({
			people: [{ matrixUserId: '@adam:acme.example.com', displayName, hasJoined: false }],
			left: []
		}),
		'en'
	).content;
}

describe("an organization's statement as a file", () => {
	it('lists the summary, the people and those who left, with a semicolon between cells and a byte order mark before the first', () => {
		const file = makeOrganizationStatementFile(makeStatement(), 'en');

		expect(file.content).toBe(
			BYTE_ORDER_MARK +
				makeLines(
					'Month;2026-12',
					'Organization ID;acme',
					'Domain;acme.example.com',
					'Billed internal users;3',
					'Month before;2026-11',
					'Billed internal users the month before;3',
					'Joined since the month before;1',
					'Left since the month before;1',
					'',
					'Matrix account;Name;Joined since the month before',
					"'@adam:acme.example.com;Adam Admin;no",
					"'@leaver:acme.example.com;;no",
					"'@mia:acme.example.com;Mia Member;yes",
					'',
					'Left since the month before',
					'Matrix account;Name',
					"'@dana:acme.example.com;Dana Disabled"
				)
		);
	});

	it('says a month is not over, and the names the directory did not give, in rows that come before the table', () => {
		const file = makeOrganizationStatementFile(
			makeStatement({ isOver: false, directory: 'unavailable' }),
			'en'
		);

		expect(file.content).toContain(
			makeLines(
				'Left since the month before;1',
				'This month is not over: the figures may still change.',
				'The names could not be read from the directory: their column is left empty.',
				'',
				'Matrix account;Name;Joined since the month before'
			)
		);
	});

	it('has no month before, no change and nobody who left in the first month, and an empty domain when it has none', () => {
		const file = makeOrganizationStatementFile(
			makeStatement({
				organization: { id: 'globex', domain: null },
				previous: null,
				people: [
					{ matrixUserId: '@gus:globex.example.com', displayName: 'Gus Owner', hasJoined: true }
				],
				billedInternalUsers: 1,
				left: []
			}),
			'en'
		);

		expect(file.content).toBe(
			BYTE_ORDER_MARK +
				makeLines(
					'Month;2026-12',
					'Organization ID;globex',
					'Domain;',
					'Billed internal users;1',
					'Month before;none (first month)',
					'',
					'Matrix account;Name;Joined since the month before',
					"'@gus:globex.example.com;Gus Owner;yes"
				)
		);
	});

	it('leaves out the block of those who left when nobody did', () => {
		const file = makeOrganizationStatementFile(makeStatement({ left: [] }), 'en');

		expect(file.content).toContain('Left since the month before;0\r\n');
		expect(file.content).not.toContain('Left since the month before\r\n');
	});

	it('is written in the language asked, with its accents', () => {
		const file = makeOrganizationStatementFile(makeStatement(), 'fr');

		expect(file.content.startsWith(`${BYTE_ORDER_MARK}Mois;2026-12\r\n`)).toBe(true);
		expect(file.content).toContain('Collaborateurs facturés;3\r\n');
		expect(file.content).toContain('Compte Matrix;Nom;Arrivé depuis le mois précédent\r\n');
		expect(file.content).toContain("'@mia:acme.example.com;Mia Member;oui\r\n");
	});

	it.each(LANGUAGES)(
		'is written in %s, with the same rows as in every other language',
		(language) => {
			const file = makeOrganizationStatementFile(makeStatement({ isOver: false }), language);

			const rows = file.content.slice(BYTE_ORDER_MARK.length).split('\r\n');
			expect(file.content.startsWith(BYTE_ORDER_MARK)).toBe(true);
			expect(rows).toHaveLength(
				makeOrganizationStatementFile(makeStatement({ isOver: false }), 'en').content.split('\r\n')
					.length
			);
			// The accounts and the names are the platform's, whatever the language.
			expect(file.content).toContain("'@adam:acme.example.com;Adam Admin;");
			expect(file.content).toContain('acme.example.com');
			expect(file.content).toContain('2026-12');
		}
	);

	it('writes a name that a spreadsheet would read as a formula as text, whatever character it starts with', () => {
		for (const name of [
			'=1+1',
			'+33 6 12 34 56 78',
			'-Anne',
			'@SUM(1+1)',
			'＝1',
			'＋1',
			'－1',
			'＠1'
		]) {
			expect(makeNamedStatement(name)).toContain(`'@adam:acme.example.com;'${name};no\r\n`);
		}
		expect(makeNamedStatement('\t=1')).toContain("'@adam:acme.example.com;'\t=1;no\r\n");
		expect(makeNamedStatement('\r=1')).toContain('\'@adam:acme.example.com;"\'\r=1";no\r\n');
	});

	it('writes a formula that holds a separator or a quote as one text, quoted', () => {
		expect(makeNamedStatement('=HYPERLINK("http://evil.example";"click")')).toContain(
			'\'@adam:acme.example.com;"\'=HYPERLINK(""http://evil.example"";""click"")";no\r\n'
		);
	});

	it('quotes a name that holds a separator, a quote or a line break, and leaves other names as they are', () => {
		expect(makeNamedStatement('Smith; John')).toContain(
			'\'@adam:acme.example.com;"Smith; John";no\r\n'
		);
		expect(makeNamedStatement('Ann "Annie" Lee')).toContain(
			'\'@adam:acme.example.com;"Ann ""Annie"" Lee";no\r\n'
		);
		expect(makeNamedStatement('Ann\nLee')).toContain('\'@adam:acme.example.com;"Ann\nLee";no\r\n');
		expect(makeNamedStatement('Zoé Ñandú, Ève')).toContain(
			"'@adam:acme.example.com;Zoé Ñandú, Ève;no\r\n"
		);
		expect(makeNamedStatement("Anne-Marie O'Neil")).toContain(
			"'@adam:acme.example.com;Anne-Marie O'Neil;no\r\n"
		);
	});

	it('writes every account as text, as a name is, since each starts with the at sign that a spreadsheet may read as a function', () => {
		const file = makeOrganizationStatementFile(
			makeStatement({
				people: [
					{
						matrixUserId: '@a.b-c_d=e/f+g:chat.acme.example.com:8448',
						displayName: null,
						hasJoined: true
					},
					{ matrixUserId: '@SUM(1+1):acme.example.com', displayName: null, hasJoined: true },
					{ matrixUserId: '=cmd|"/c calc"!A1', displayName: null, hasJoined: true }
				],
				left: []
			}),
			'en'
		);

		expect(file.content).toContain("'@a.b-c_d=e/f+g:chat.acme.example.com:8448;;yes\r\n");
		expect(file.content).toContain("'@SUM(1+1):acme.example.com;;yes\r\n");
		expect(file.content).toContain('"\'=cmd|""/c calc""!A1";;yes\r\n');
	});

	it('holds no price: only the counts, the accounts, the names and the words of the language', () => {
		for (const language of LANGUAGES) {
			const { content } = makeOrganizationStatementFile(makeStatement(), language);

			expect(content).not.toMatch(/[€$£¥]|price|prix|preis|precio|prezzo|цен|giá/i);
		}
	});
});

describe("every organization's statement of a month as a file", () => {
	it('has a line per organization, an empty domain for one the control plane does not give', () => {
		const file = makeMonthStatementsFile(makeMonthPage(), 'en');

		expect(file.content).toBe(
			BYTE_ORDER_MARK +
				makeLines(
					'Month;2026-12',
					'Month before;2026-11',
					'',
					'Organization ID;Domain;Billed internal users;Billed internal users the month before;Joined since the month before;Left since the month before',
					'acme;acme.example.com;3;3;1;1',
					'soylent;;0;2;0;2'
				)
		);
	});

	it('says a month is not over and that the domains could not be read', () => {
		const file = makeMonthStatementsFile(
			makeMonthPage({ isOver: false, controlPlane: 'unavailable' }),
			'en'
		);

		expect(file.content).toContain(
			makeLines(
				'Month before;2026-11',
				'This month is not over: the figures may still change.',
				'The domains could not be read: their column is left empty.',
				''
			)
		);
	});

	it('has no month before in the first month of the platform', () => {
		const file = makeMonthStatementsFile(makeMonthPage({ previousMonth: null }), 'fr');

		expect(file.content).toContain(`Mois précédent;aucun (premier mois)\r\n`);
	});

	it('has the headers alone for a month in which no organization has a line, and is written in each language with a byte order mark', () => {
		for (const language of LANGUAGES) {
			const file = makeMonthStatementsFile(makeMonthPage({ organizations: [] }), language);

			// The month, the month before, a blank row and the headers, each row ended by a line break.
			expect(file.content.startsWith(`${BYTE_ORDER_MARK}`)).toBe(true);
			expect(file.content.split('\r\n')).toHaveLength(5);
			expect(file.content.split('\r\n')[3]?.split(';')).toHaveLength(6);
		}
	});

	it('writes an identifier or a domain that a spreadsheet would read as a formula as text', () => {
		const file = makeMonthStatementsFile(
			makeMonthPage({
				organizations: [
					{
						id: '=1+1',
						domain: '-evil.example.com',
						billedInternalUsers: 1,
						previousBilledInternalUsers: 0,
						joined: 1,
						left: 0
					}
				]
			}),
			'en'
		);

		expect(file.content).toContain("'=1+1;'-evil.example.com;1;0;1;0\r\n");
	});
});

describe('the name of a statement file', () => {
	it('names the domain and the month, or the identifier when the organization has no domain', () => {
		expect(makeOrganizationStatementFile(makeStatement(), 'en').name).toBe(
			'statement-acme.example.com-2026-12.csv'
		);
		expect(
			makeOrganizationStatementFile(
				makeStatement({ organization: { id: 'globex', domain: null } }),
				'en'
			).name
		).toBe('statement-globex-2026-12.csv');
		expect(makeMonthStatementsFile(makeMonthPage(), 'en').name).toBe('statements-2026-12.csv');
	});

	it('holds plain ASCII letters, digits, dots and hyphens whatever the domain is, and stays short', () => {
		const names = [
			'évil"; filename=x.exe',
			'../../etc/passwd',
			'a b\r\nc',
			'日本語.example.com',
			`${'long-'.repeat(40)}.example.com`
		].map(
			(domain) =>
				makeOrganizationStatementFile(makeStatement({ organization: { id: 'acme', domain } }), 'en')
					.name
		);

		for (const name of names) {
			expect(name).toMatch(/^statement-[A-Za-z0-9][A-Za-z0-9.-]*-2026-12\.csv$/);
			expect(name.length).toBeLessThanOrEqual(100);
			expect(name).not.toContain('..');
		}
	});

	it('falls back on the identifier when nothing of the domain is left, and on a word when nothing of that is', () => {
		expect(
			makeOrganizationStatementFile(
				makeStatement({ organization: { id: 'acme', domain: '日本語' } }),
				'en'
			).name
		).toBe('statement-acme-2026-12.csv');
		expect(
			makeOrganizationStatementFile(
				makeStatement({ organization: { id: '日本語', domain: null } }),
				'en'
			).name
		).toBe('statement-organization-2026-12.csv');
	});
});

describe('the texts of a file', () => {
	it.each(LANGUAGES)(
		'has none in %s that holds a separator, a quote or a line break, or starts as a formula',
		(language) => {
			for (const [key, text] of Object.entries(CATALOGUES[language].statements)) {
				expect(text.length, `${language} ${key}`).toBeGreaterThan(0);
				expect(text, `${language} ${key}`).not.toMatch(/[;"\r\n]/);
				expect(text, `${language} ${key}`).not.toMatch(/^[=+\-@\t]/);
			}
		}
	);
});

describe('the language of a file', () => {
	it('is French when none is asked, and the one asked among the seven', () => {
		expect(parseStatementLanguage({})).toBe('fr');
		for (const language of LANGUAGES) {
			expect(parseStatementLanguage({ language })).toBe(language);
		}
	});

	it('is none for a language that is not one of the seven, for a list of them, or for a parameter that is not known', () => {
		for (const query of [
			{ language: 'pt' },
			{ language: 'FR' },
			{ language: '' },
			{ language: ['fr', 'en'] },
			{ lang: 'fr' },
			{ language: 'fr', other: '1' }
		]) {
			expect(parseStatementLanguage(query)).toBeNull();
		}
	});
});
